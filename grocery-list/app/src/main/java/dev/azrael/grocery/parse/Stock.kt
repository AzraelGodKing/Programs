package dev.azrael.grocery.parse

import kotlin.math.abs

/**
 * How much of something is in the Cabinet, and what cooking does to it. Plain Kotlin so the rules
 * have unit tests.
 *
 * Amounts are kept in the unit they were bought in. A count with a package size, like
 * "1 block (8 oz) cream cheese", is kept as the size (8 oz), so a recipe that uses 4 oz leaves 4 oz.
 */
object Stock {
    /** "8 oz", "15-oz", "1.5 lb", "500 g", "12 fl oz" inside a note such as "8 oz" or "15 oz each". */
    private val sizeInNote = Regex(
        "(\\d+\\s+\\d+/\\d+|\\d+/\\d+|\\d*\\.\\d+|\\d+)\\s*-?\\s*(fl\\.?\\s*oz|fluid ounces?|[a-zA-Z]+)\\b",
    )

    /** Left over below this share of the amount is treated as used up (crumbs in the bag). */
    private const val USED_UP_SHARE = 0.02

    /** At or under this share of what was bought, an item is running low. */
    const val LOW_SHARE = 0.25

    /**
     * The amount a line on the list or a recipe really stands for. A count or bare number with a
     * measured package size in its note becomes that size times the count, so
     * "2 cans (15 oz)" is 30 oz and "1 block (8 oz)" is 8 oz. Anything else stays as written.
     */
    fun amountOf(quantity: Double?, unit: String?, note: String?): Amount {
        val def = Units.def(unit)
        val countLike = unit == null || def?.family == UnitFamily.COUNT
        if (countLike && note != null) {
            val size = packageSize(note)
            if (size != null) return Amount((quantity ?: 1.0) * size.quantity!!, size.unit)
        }
        return Amount(quantity, unit)
    }

    /** The first measured size (volume or weight) in a note, or null. */
    fun packageSize(note: String): Amount? {
        for (m in sizeInNote.findAll(Quantities.normalizeFractions(note))) {
            val unit = Units.lookup(m.groupValues[2].replace(Regex("\\s+"), " ")) ?: continue
            val def = Units.def(unit) ?: continue
            if (def.family == UnitFamily.COUNT) continue
            val q = Quantities.parse(m.groupValues[1]) ?: continue
            if (q <= 0) continue
            return Amount(q, unit)
        }
        return null
    }

    /** [amount] expressed in [unit], or null when the two can't be compared (2 cans vs 1 lb). */
    fun inUnit(amount: Amount, unit: String?): Double? {
        val q = amount.quantity ?: return null
        if (amount.unit == unit) return q
        return Units.convert(q, amount.unit, unit)
    }

    sealed interface Use {
        /** Some is left, in the unit the Cabinet keeps it in. */
        data class Left(val remaining: Amount) : Use

        /** All of it (or near enough) went into the dish. */
        data object UsedUp : Use

        /** The Cabinet doesn't know how much there is, so nothing changes. */
        data object NotTracked : Use

        /** The recipe gives no amount ("salt to taste"), so nothing changes. */
        data object NoAmount : Use

        /** The units can't be compared (recipe says 1 lb, Cabinet has 2 cans), so nothing changes. */
        data object CantCompare : Use
    }

    /** What's left of [have] after cooking with [used]. */
    fun use(have: Amount, used: Amount): Use {
        val haveQ = have.quantity ?: return Use.NotTracked
        if (used.quantity == null) return Use.NoAmount
        val usedQ = inUnit(used, have.unit) ?: return Use.CantCompare
        val left = haveQ - usedQ
        if (left <= haveQ * USED_UP_SHARE + 1e-9) return Use.UsedUp
        return Use.Left(Amount(left, have.unit))
    }

    /** Adds a purchase onto what's already there. Amounts that can't be added replace the old one. */
    fun restock(have: Amount?, bought: Amount): Amount {
        if (have?.quantity == null) return bought
        if (bought.quantity == null) return have
        val add = inUnit(bought, have.unit) ?: return bought
        return Amount(have.quantity + add, have.unit)
    }

    /** True when at most [LOW_SHARE] of what was bought is left. */
    fun isLow(quantity: Double?, full: Double?): Boolean {
        if (quantity == null || full == null || full <= 0) return false
        return quantity / full <= LOW_SHARE + 1e-9
    }

    enum class Cover {
        /** Enough in the Cabinet for the recipe. */
        ENOUGH,

        /** Some, but less than the recipe needs. */
        SOME,

        /** In the Cabinet, but the amounts can't be compared or aren't known: counts as on hand. */
        ON_HAND,
    }

    /** How well [have] covers [need]. */
    fun covers(have: Amount, need: Amount): Cover {
        val haveQ = have.quantity ?: return Cover.ON_HAND
        if (need.quantity == null) return Cover.ON_HAND
        val needQ = inUnit(need, have.unit) ?: return Cover.ON_HAND
        return if (haveQ + 1e-9 >= needQ) Cover.ENOUGH else Cover.SOME
    }

    /** Puts an amount in an easy unit for showing: 0.25 lb is 4 oz, 0.5 tbsp is 1 1/2 tsp. */
    fun tidy(amount: Amount): Amount {
        var q = amount.quantity ?: return amount
        var u = amount.unit
        val demotions =
            mapOf("lb" to "oz", "kg" to "g", "l" to "ml", "gallon" to "quart", "quart" to "cup", "cup" to "tbsp", "tbsp" to "tsp")
        val below = mapOf("lb" to 1.0, "kg" to 1.0, "l" to 1.0, "gallon" to 1.0, "quart" to 1.0, "cup" to 0.25, "tbsp" to 1.0)
        while (true) {
            val next = demotions[u] ?: break
            if (q >= (below[u] ?: break) - 1e-9) break
            q = Units.convert(q, u, next) ?: break
            u = next
        }
        val (sq, su) = Units.simplify(q, u)
        return Amount(round(sq), su)
    }

    /** "4 oz", "1 1/2 cups", or "" with no amount. */
    fun label(quantity: Double?, unit: String?): String {
        val t = tidy(Amount(quantity, unit))
        return formatAmount(t.quantity, t.unit)
    }

    private fun round(q: Double): Double {
        val r = Math.round(q * 100) / 100.0
        return if (abs(r) < 1e-9) 0.0 else r
    }

    /** One Cabinet item, as the cooking plan sees it. */
    data class Item(val id: Long, val key: String, val name: String, val quantity: Double?, val unit: String?)

    /** What cooking one recipe line does to one Cabinet item. */
    data class Step(
        /** The recipe line, as shown: "4 oz cream cheese". */
        val ingredient: String,
        val item: Item,
        val use: Use,
        /** Amount before this line, after any earlier line of the same recipe used some. */
        val before: Amount,
    )

    /**
     * Matches each recipe line to the Cabinet and works out what's left. Lines not in the Cabinet are
     * left out. Two lines that use the same item (garlic cloves and minced garlic) both come off it.
     */
    fun planCooking(ingredients: List<ParsedIngredient>, cabinet: List<Item>): List<Step> {
        val byKey = cabinet.associateBy { it.key }
        val current = cabinet.associate { it.id to Amount(it.quantity, it.unit) }.toMutableMap()
        val steps = mutableListOf<Step>()
        for (ing in ingredients) {
            val key = CabinetMatch.find(ing.key, byKey.keys) ?: continue
            val item = byKey.getValue(key)
            val before = current.getValue(item.id)
            if (before.quantity != null && before.quantity <= 0.0) continue
            val use = use(before, amountOf(ing.quantity, ing.unit, ing.note))
            when (use) {
                is Use.Left -> current[item.id] = use.remaining
                Use.UsedUp -> current[item.id] = Amount(0.0, before.unit)
                else -> Unit
            }
            steps +=
                Step(listOf(formatAmount(ing.quantity, ing.unit), ing.name).filter { it.isNotEmpty() }.joinToString(" "), item, use, before)
        }
        return steps
    }

    /** The last state of each item after a plan: only its final step counts. */
    fun finalUses(steps: List<Step>): Map<Long, Use> {
        val out = linkedMapOf<Long, Use>()
        for (s in steps) {
            when (s.use) {
                is Use.Left, Use.UsedUp -> out[s.item.id] = s.use
                else -> out.putIfAbsent(s.item.id, s.use)
            }
        }
        return out
    }
}
