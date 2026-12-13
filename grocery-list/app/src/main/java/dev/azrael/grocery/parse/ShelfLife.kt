package dev.azrael.grocery.parse

/**
 * A typical fridge or counter life for fresh food, used to fill in a best-before date when you
 * confirm what you bought. Only a starting guess: the date can be changed in the Cabinet.
 * Shelf-stable things (cans, jars, pasta, spices, frozen food) get no date.
 */
object ShelfLife {
    // Checked top to bottom; the first phrase found wins, so specific ones come before broad ones.
    private val rules: List<Pair<String, Int>> = listOf(
        "leftover" to 4,
        "rotisserie" to 4,
        "ground beef" to 2, "ground turkey" to 2, "ground pork" to 2, "ground chicken" to 2,
        "deli" to 5, "lunch meat" to 5, "ham" to 5,
        "bacon" to 7, "hot dog" to 10, "sausage" to 3,
        "salmon" to 2, "shrimp" to 2, "fish" to 2, "tilapia" to 2, "cod" to 2, "tuna steak" to 2,
        "chicken" to 2, "turkey" to 2, "beef" to 3, "steak" to 3, "pork" to 3, "lamb" to 3,
        "cream cheese" to 14, "sour cream" to 14, "cottage cheese" to 7, "ricotta" to 7,
        "heavy cream" to 10, "whipping cream" to 10, "half and half" to 10, "buttermilk" to 14,
        "yogurt" to 14, "milk" to 7,
        "shredded" to 21, "parmesan" to 60, "cheese" to 28,
        "eggplant" to 7, "egg" to 28, "butter" to 60,
        "tortilla" to 14, "bread" to 6, "bun" to 6, "roll" to 6, "bagel" to 6,
        "berries" to 4, "berry" to 4, "strawberr" to 4, "raspberr" to 3, "blueberr" to 7,
        "lettuce" to 5, "spinach" to 5, "arugula" to 4, "kale" to 6, "greens" to 5, "salad" to 4,
        "cilantro" to 6, "parsley" to 7, "basil" to 5, "mint" to 6, "dill" to 6, "green onion" to 6, "scallion" to 6,
        "mushroom" to 6, "avocado" to 4, "banana" to 5, "tomato" to 6, "cucumber" to 7, "zucchini" to 6,
        "bell pepper" to 7, "pepper" to 7, "broccoli" to 6, "cauliflower" to 7, "asparagus" to 4, "green bean" to 6,
        "corn" to 3, "celery" to 14, "carrot" to 21, "cabbage" to 21,
        "lemon" to 21, "lime" to 21, "orange" to 14, "grape" to 7, "apple" to 30, "pear" to 7,
        "sweet potato" to 21, "potato" to 30, "onion" to 30, "shallot" to 30, "garlic" to 60, "ginger" to 21,
    )

    /** Things kept a long time, or bought frozen or dried, that never get a guess. */
    private val keeps = listOf(
        "frozen", "dried", "powder", "canned", "can ", "jar", "flakes", "seasoning", "sauce", "broth", "stock",
        "peanut butter", "almond butter", "garlic salt", "onion salt", "pasta", "noodle", "rice",
    )

    private val freshSections = setOf(Category.PRODUCE, Category.MEAT, Category.DAIRY, Category.BAKERY, Category.OTHER)

    /** Days until a fresh [name] usually goes off, or null when it keeps (or isn't known). */
    fun days(name: String, category: Category): Int? {
        if (category !in freshSections) return null
        val n = " " + name.lowercase() + " "
        if (keeps.any { n.contains(it) }) return null
        rules.firstOrNull { (phrase, _) -> n.contains(phrase) }?.let { return it.second }
        return when (category) {
            Category.PRODUCE -> 7
            Category.MEAT -> 2
            Category.DAIRY -> 10
            Category.BAKERY -> 5
            else -> null
        }
    }
}
