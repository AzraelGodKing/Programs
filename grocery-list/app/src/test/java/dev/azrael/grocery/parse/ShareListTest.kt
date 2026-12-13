package dev.azrael.grocery.parse

import org.junit.Assert.assertEquals
import org.junit.Test

class ShareListTest {
    @Test fun groupsByStoreOrder() {
        val text = ShareList.text(
            listOf(
                ShareList.Line(Category.DAIRY, "8 oz", "Cream cheese", null),
                ShareList.Line(Category.PRODUCE, "1", "Garlic", "need 3 cloves"),
            ),
            StoreOrder(aisles = mapOf(Category.DAIRY to "Back wall")),
        )
        assertEquals(
            "Grocery list (2 items)\n\nProduce\n- 1 Garlic (need 3 cloves)\n\nDairy & Eggs · Back wall\n- 8 oz Cream cheese",
            text,
        )
    }

    @Test fun emptyListIsEmpty() {
        assertEquals("", ShareList.text(emptyList(), StoreOrder()))
    }
}
