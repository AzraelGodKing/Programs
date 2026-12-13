package dev.azrael.grocery.parse

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ShelfLifeTest {
    private fun days(name: String) = ShelfLife.days(name, Categorizer.categorize(name, null))

    @Test fun freshFoodGetsATypicalLife() {
        assertEquals(2, days("boneless skinless chicken breasts"))
        assertEquals(14, days("cream cheese"))
        assertEquals(7, days("milk"))
        assertEquals(28, days("eggs"))
        assertEquals(30, days("yellow onion"))
    }

    @Test fun keepersGetNoDate() {
        assertNull(days("marinara sauce"))
        assertNull(days("garlic powder"))
        assertNull(days("rotini noodles"))
        assertNull(days("low-sodium chicken broth"))
        assertNull(ShelfLife.days("frozen peas", Category.FROZEN))
    }

    @Test fun specificBeforeBroad() {
        assertEquals(7, ShelfLife.days("eggplant", Category.PRODUCE))
        assertEquals(21, ShelfLife.days("sweet potatoes", Category.PRODUCE))
        assertEquals(4, ShelfLife.days("Leftovers: Chili", Category.OTHER))
    }
}
