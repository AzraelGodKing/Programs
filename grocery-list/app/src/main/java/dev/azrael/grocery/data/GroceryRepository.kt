package dev.azrael.grocery.data

import androidx.room.withTransaction
import dev.azrael.grocery.barcode.ScannedProduct
import dev.azrael.grocery.nutrition.DashCheck
import dev.azrael.grocery.parse.Amount
import dev.azrael.grocery.parse.Categorizer
import dev.azrael.grocery.parse.Category
import dev.azrael.grocery.parse.CombinedLine
import dev.azrael.grocery.parse.ImportedRecipe
import dev.azrael.grocery.parse.IngredientParser
import dev.azrael.grocery.parse.Merge
import dev.azrael.grocery.parse.NameKey
import dev.azrael.grocery.parse.ParsedIngredient
import dev.azrael.grocery.parse.ShelfLife
import dev.azrael.grocery.parse.Stock
import kotlinx.coroutines.flow.Flow
import java.time.LocalDate

class GroceryRepository(private val db: GroceryDatabase, private val layout: StoreLayout? = null) {
    private val dao = db.groceryDao()
    private val cabinetDao = db.cabinetDao()
    private val recipeDao = db.recipeDao()
    private val mealPlanDao = db.mealPlanDao()
    private val purchaseDao = db.purchaseDao()

    val items: Flow<List<GroceryItem>> = dao.observeAll()
    val cabinet: Flow<List<CabinetItem>> = cabinetDao.observeAll()
    val recipes: Flow<List<Recipe>> = recipeDao.observeAll()

    /** What you buy most over the last 90 days, for Buy again. */
    val usual: Flow<List<Usual>> = purchaseDao.observeUsual(System.currentTimeMillis() - 90L * DAY_MS, 12)

    /** Spent on priced lines since the first of this month. */
    val spentThisMonth: Flow<Double> =
        purchaseDao.observeSpent(LocalDate.now().withDayOfMonth(1).atStartOfDay(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli())

    /** Adds recipe ingredients, folding each into a matching unchecked line when the units allow. */
    suspend fun addIngredients(ingredients: List<ParsedIngredient>, source: String?) = db.withTransaction {
        ingredients.forEach { addOne(it.name, it.quantity, it.unit, it.note, source) }
    }

    /** Adds a single item typed in by hand; it merges the same way recipe lines do. */
    suspend fun addManual(name: String, quantity: Double?, unit: String?, note: String?, category: String?) =
        db.withTransaction { addOne(name, quantity, unit, note, null, category) }

    private suspend fun addOne(
        name: String,
        quantity: Double?,
        unit: String?,
        note: String?,
        source: String?,
        categoryOverride: String? = null,
    ) {
        val key = NameKey.of(name)
        for (existing in dao.findUncheckedByKey(key)) {
            val merged = Merge.combine(
                Amount(existing.quantity, existing.unit),
                Amount(quantity, unit),
            ) ?: continue
            dao.update(
                existing.copy(
                    quantity = merged.quantity,
                    unit = merged.unit,
                    note = joinDistinct(existing.note, note, "; "),
                    sources = joinDistinct(existing.sources, source, " · "),
                ),
            )
            return
        }
        dao.insert(
            GroceryItem(
                name = name.replaceFirstChar { it.uppercase() },
                key = key,
                quantity = quantity,
                unit = unit,
                category = categoryOverride ?: sectionFor(name, unit).name,
                note = note,
                sources = source,
                price = purchaseDao.lastPrice(key),
            ),
        )
    }

    suspend fun update(item: GroceryItem) = dao.update(item.copy(key = NameKey.of(item.name)))

    /** Sets the price on the newest unchecked line for [name] (the one just added or merged into). */
    suspend fun priceNewest(name: String, price: Double) {
        dao.findUncheckedByKey(NameKey.of(name)).maxByOrNull { it.createdAt }?.let { dao.update(it.copy(price = price)) }
    }
    suspend fun delete(item: GroceryItem) = dao.delete(item)
    suspend fun restore(item: GroceryItem) { dao.insert(item) }
    suspend fun setChecked(item: GroceryItem, checked: Boolean) = dao.setChecked(item.id, checked)
    suspend fun setChecked(id: Long, checked: Boolean) = dao.setChecked(id, checked)
    suspend fun uncheckAll() = dao.uncheckAll()
    suspend fun deleteChecked() = dao.deleteChecked()
    suspend fun deleteAll() = dao.deleteAll()

    // Cabinet: things already at home.

    /** Adds to the Cabinet; does nothing when an item with the same key is already there. */
    suspend fun addToCabinet(name: String, category: String? = null) {
        val clean = name.trim()
        if (clean.isEmpty()) return
        cabinetDao.insert(cabinetItemFor(clean, category))
    }

    /**
     * Adds typed text like "8 oz cream cheese" or "12 eggs" to the Cabinet with its amount. If the item is
     * already there, the amount is added on (a restock). Text without an amount is added as before.
     */
    suspend fun addToCabinetText(text: String) = db.withTransaction {
        val clean = text.trim()
        if (clean.isEmpty()) return@withTransaction
        val parsed = IngredientParser.parseLine(clean)
        if (parsed == null || parsed.quantity == null) {
            addToCabinet(parsed?.name ?: clean)
            return@withTransaction
        }
        stock(parsed.name, null, Stock.amountOf(parsed.quantity, parsed.unit, parsed.note), expiresOn = null)
    }

    /** Puts [amount] of [name] in the Cabinet, adding onto what's there. */
    private suspend fun stock(name: String, category: String?, amount: Amount, expiresOn: Long?) {
        val fresh = cabinetItemFor(name, category)
        val existing = cabinetDao.findByKey(fresh.key)
        if (existing == null) {
            cabinetDao.insert(
                fresh.copy(quantity = amount.quantity, unit = amount.unit, fullQuantity = amount.quantity, expiresOn = expiresOn),
            )
        } else {
            val total = Stock.restock(existing.amount.takeIf { it.quantity != null }, amount)
            cabinetDao.update(
                existing.copy(
                    quantity = total.quantity,
                    unit = total.unit,
                    fullQuantity = total.quantity,
                    expiresOn = existing.expiresOn ?: expiresOn,
                ),
            )
        }
    }

    /** Sets how much is left by hand. A bigger amount, or a new unit, counts as a restock. */
    suspend fun setCabinetAmount(item: CabinetItem, quantity: Double?, unit: String?, staple: Boolean = item.staple) {
        val full = when {
            quantity == null -> null
            unit != item.unit || item.fullQuantity == null || quantity > item.fullQuantity -> quantity
            else -> item.fullQuantity
        }
        cabinetDao.update(item.copy(quantity = quantity, unit = unit, fullQuantity = full, staple = staple))
    }

    suspend fun setStaple(item: CabinetItem, staple: Boolean) = cabinetDao.update(item.copy(staple = staple))

    /** Puts every running-low Cabinet item on the list (unless it's there already). Returns how many. */
    suspend fun lowToList(): Int = db.withTransaction {
        var added = 0
        cabinetDao.getAll().filter { it.isLow }.forEach { if (addIfMissing(it)) added++ }
        added
    }

    /** Adds a Cabinet item to the list when no unchecked line for it is there yet. */
    private suspend fun addIfMissing(item: CabinetItem): Boolean {
        if (dao.findUncheckedByKey(item.key).isNotEmpty()) return false
        addOne(item.name, null, null, if (item.staple) "Staple" else null, null, item.category)
        return true
    }

    suspend fun setExpiry(item: CabinetItem, expiresOn: Long?) = cabinetDao.setExpiry(item.id, expiresOn)

    /** Cabinet items that have an expiry date, for the daily reminder. */
    suspend fun cabinetWithExpiry(): List<CabinetItem> = cabinetDao.getWithExpiry()

    /**
     * Adds a scanned product to the Cabinet with its label sodium. If the Cabinet already has an item with
     * the same name, that item gets the barcode and sodium instead of a second line.
     */
    suspend fun addScannedToCabinet(product: ScannedProduct) = db.withTransaction {
        val fresh = cabinetItemFor(product.name, null).copy(
            barcode = product.barcode,
            sodiumMgPerServing = product.sodiumMgPerServing,
            sodiumMgPer100g = product.sodiumMgPer100g,
            potassiumMgPerServing = product.potassiumMgPerServing,
            servingSize = product.servingSize,
        )
        val existing = cabinetDao.findByKey(fresh.key)
        if (existing == null) {
            cabinetDao.insert(fresh)
        } else {
            cabinetDao.update(
                fresh.copy(
                    id = existing.id,
                    name = existing.name,
                    category = existing.category,
                    addedAt = existing.addedAt,
                    expiresOn = existing.expiresOn,
                    quantity = existing.quantity,
                    unit = existing.unit,
                    fullQuantity = existing.fullQuantity,
                    staple = existing.staple,
                ),
            )
        }
    }

    suspend fun removeFromCabinet(item: CabinetItem) = cabinetDao.delete(item)
    suspend fun restoreToCabinet(item: CabinetItem) { cabinetDao.insert(item) }
    suspend fun clearCabinet() = cabinetDao.deleteAll()

    /** Ran out of something: takes it out of the Cabinet and puts it on the grocery list. */
    suspend fun cabinetToList(item: CabinetItem) = db.withTransaction {
        cabinetDao.delete(item)
        addOne(item.name, null, null, null, null, item.category)
    }

    /** Bought it: every checked line goes into the Cabinet and off the list. Returns how many moved. */
    suspend fun moveCheckedToCabinet(): Int = confirmBought(dao.getChecked().map { it.id }.toSet())

    /**
     * You confirmed you bought these lines: each goes into the Cabinet with its amount (a package size
     * like "8 oz" counts as the amount), added onto what's already there, with a typical best-before
     * date for fresh food, and is remembered for Buy again and its price. Returns how many moved.
     */
    suspend fun confirmBought(ids: Set<Long>): Int = db.withTransaction {
        val lines = dao.getChecked().filter { it.id in ids }
        val today = LocalDate.now()
        for (line in lines) {
            val amount = Stock.amountOf(line.quantity, line.unit, line.note)
            val expires = ShelfLife.days(line.name, line.categoryEnum)?.let { today.plusDays(it.toLong()).toEpochDay() }
            stock(line.name, line.category, amount, expires)
            purchaseDao.insert(
                Purchase(
                    key = line.key,
                    name = line.name,
                    category = line.category,
                    quantity = line.quantity,
                    unit = line.unit,
                    price = line.price,
                ),
            )
            dao.delete(line)
        }
        lines.size
    }

    /** What cooking did, for the message afterwards. */
    data class CookResult(
        /** Used up and taken out of the Cabinet; not staples (those went on the list). */
        val usedUp: List<CabinetItem>,
        /** Staples that ran low or out and went on the grocery list. */
        val restocked: List<String>,
        /** Items whose amount went down. */
        val updated: Int,
    )

    /**
     * Takes what a recipe used out of the Cabinet. [uses] is each item's final state from
     * Stock.finalUses. Staples that run low or out go on the list. [leftovers] adds a dish to the
     * Cabinet with a short best-before date. [planned] is marked cooked.
     */
    suspend fun cook(
        uses: Map<Long, Stock.Use>,
        leftovers: String? = null,
        planned: MealPlanEntry? = null,
    ): CookResult = db.withTransaction {
        val usedUp = mutableListOf<CabinetItem>()
        val restocked = mutableListOf<String>()
        var updated = 0
        val items = cabinetDao.getAll().associateBy { it.id }
        for ((id, use) in uses) {
            val item = items[id] ?: continue
            when (use) {
                is Stock.Use.Left -> {
                    val after = item.copy(quantity = use.remaining.quantity, unit = use.remaining.unit)
                    cabinetDao.update(after)
                    updated++
                    if (after.staple && after.isLow && addIfMissing(after)) restocked += after.name
                }
                Stock.Use.UsedUp -> {
                    cabinetDao.delete(item)
                    if (item.staple) {
                        if (addIfMissing(item)) restocked += item.name
                    } else {
                        usedUp += item
                    }
                }
                else -> Unit
            }
        }
        leftovers?.trim()?.takeIf { it.isNotEmpty() }?.let { dish ->
            val name = "Leftovers: $dish"
            val days = ShelfLife.days(name, Category.OTHER) ?: 4
            val fresh = cabinetItemFor(name, Category.OTHER.name)
            val existing = cabinetDao.findByKey(fresh.key)
            val expires = LocalDate.now().plusDays(days.toLong()).toEpochDay()
            if (existing == null) cabinetDao.insert(fresh.copy(expiresOn = expires)) else cabinetDao.update(existing.copy(expiresOn = expires))
        }
        planned?.let { mealPlanDao.update(it.copy(cookedAt = System.currentTimeMillis())) }
        CookResult(usedUp, restocked, updated)
    }

    /** Used-up items you chose to buy again. */
    suspend fun usedUpToList(items: List<CabinetItem>) = db.withTransaction {
        items.forEach { addIfMissing(it) }
    }

    // Recipe box.

    suspend fun saveRecipe(title: String, servings: Int, text: String): Long =
        recipeDao.insert(Recipe(title = title.trim(), servings = servings.coerceAtLeast(1), text = text.trim()))

    suspend fun updateRecipe(recipe: Recipe) = recipeDao.update(recipe)
    /** Also takes the recipe off the meal plan. */
    suspend fun deleteRecipe(recipe: Recipe) = db.withTransaction {
        mealPlanDao.deleteForRecipe(recipe.id)
        recipeDao.delete(recipe)
    }

    /**
     * Saves imported recipes, each with a DASH check line at the top. One whose title is already
     * in the box is skipped. Returns how many were added.
     */
    suspend fun importRecipes(recipes: List<ImportedRecipe>): Int = db.withTransaction {
        val have = recipeDao.titles().map { it.trim().lowercase() }.toMutableSet()
        var added = 0
        for (r in recipes) {
            if (!have.add(r.title.trim().lowercase())) continue
            val checked = DashCheck.annotate(r)
            saveRecipe(checked.title, checked.servings, checked.text)
            added++
        }
        added
    }

    /** Puts a saved recipe's chosen (already scaled) ingredients on the list. */
    suspend fun addRecipeToList(recipe: Recipe, ingredients: List<ParsedIngredient>) = db.withTransaction {
        ingredients.forEach { addOne(it.name, it.quantity, it.unit, it.note, recipe.title) }
        recipeDao.markAdded(recipe.id, System.currentTimeMillis())
    }

    // Meal plan.

    fun mealPlan(from: LocalDate, to: LocalDate): Flow<List<MealPlanEntry>> =
        mealPlanDao.observeRange(from.toEpochDay(), to.toEpochDay())

    suspend fun planMeal(day: LocalDate, recipe: Recipe, servings: Int) {
        mealPlanDao.insert(MealPlanEntry(day = day.toEpochDay(), recipeId = recipe.id, servings = servings))
    }

    suspend fun updatePlanned(entry: MealPlanEntry) = mealPlanDao.update(entry)
    suspend fun unplan(entry: MealPlanEntry) = mealPlanDao.delete(entry)
    suspend fun restorePlanned(entry: MealPlanEntry) { mealPlanDao.insert(entry) }
    suspend fun clearPlan(from: LocalDate, to: LocalDate) = mealPlanDao.deleteRange(from.toEpochDay(), to.toEpochDay())

    /** Puts the week's combined lines on the list; each merges into the list like any other line. */
    suspend fun addCombinedToList(lines: List<CombinedLine>, recipeIds: Collection<Long>) = db.withTransaction {
        lines.forEach { addOne(it.name, it.quantity, it.unit, it.note, it.sources.joinToString(" · ").ifEmpty { null }) }
        val now = System.currentTimeMillis()
        recipeIds.forEach { recipeDao.markAdded(it, now) }
    }

    private companion object {
        const val DAY_MS = 24L * 60 * 60 * 1000
    }

    private fun cabinetItemFor(name: String, category: String?) = CabinetItem(
        name = name.replaceFirstChar { it.uppercase() },
        key = NameKey.of(name),
        category = category ?: sectionFor(name, null).name,
    )

    /** A section you moved this item to before, else the built-in guess. */
    private fun sectionFor(name: String, unit: String?) =
        layout?.order?.value?.sectionFor(name, unit) ?: Categorizer.categorize(name, unit)

    private fun joinDistinct(a: String?, b: String?, sep: String): String? {
        val parts = (a?.split(sep).orEmpty() + listOfNotNull(b)).map { it.trim() }.filter { it.isNotEmpty() }.distinct()
        return parts.joinToString(sep).ifEmpty { null }
    }
}
