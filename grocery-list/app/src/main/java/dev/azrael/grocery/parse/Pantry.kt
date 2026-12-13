package dev.azrael.grocery.parse

/**
 * Checks a recipe against the Cabinet, with amounts when the Cabinet knows them. Plain Kotlin so it
 * has tests.
 */
object Pantry {
    /** Never needs buying, so it doesn't count against "can make now". */
    private val free = setOf("water", "ice", "ice cube", "hot water", "cold water", "warm water", "boiling water")

    /** One Cabinet item, as matching sees it. */
    data class OnHand(val key: String, val quantity: Double?, val unit: String?)

    /** How a recipe line stands against the Cabinet. */
    data class Line(
        /** null when it isn't in the Cabinet. */
        val cover: Stock.Cover?,
        /** What the Cabinet has, for "You have 4 oz"; null when not known. */
        val have: Amount?,
    ) {
        /** Doesn't need buying: enough, or on hand with no amounts to compare. */
        val covered: Boolean get() = cover == Stock.Cover.ENOUGH || cover == Stock.Cover.ON_HAND
    }

    fun isFree(ingredient: ParsedIngredient): Boolean = ingredient.key in free

    fun check(ingredient: ParsedIngredient, cabinet: Map<String, OnHand>): Line {
        if (isFree(ingredient)) return Line(Stock.Cover.ON_HAND, null)
        val key = CabinetMatch.find(ingredient.key, cabinet.keys) ?: return Line(null, null)
        val have = cabinet.getValue(key)
        val haveAmount = Amount(have.quantity, have.unit)
        val need = Stock.amountOf(ingredient.quantity, ingredient.unit, ingredient.note)
        return Line(Stock.covers(haveAmount, need), haveAmount.takeIf { it.quantity != null })
    }

    data class Readiness(val have: Int, val total: Int) {
        val missing: Int get() = total - have
        val ready: Boolean get() = total > 0 && missing == 0
    }

    /** How many of a recipe's lines the Cabinet already covers. */
    fun readiness(ingredients: List<ParsedIngredient>, cabinet: Map<String, OnHand>): Readiness =
        Readiness(ingredients.count { check(it, cabinet).covered }, ingredients.size)

    fun index(items: List<OnHand>): Map<String, OnHand> = items.associateBy { it.key }
}
