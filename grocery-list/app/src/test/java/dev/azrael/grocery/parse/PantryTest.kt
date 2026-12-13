package dev.azrael.grocery.parse

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PantryTest {
    private fun line(text: String) = IngredientParser.parseLine(text)!!
    private val cabinet = Pantry.index(
        listOf(
            Pantry.OnHand("cream cheese", 4.0, "oz"),
            Pantry.OnHand("salt", null, null),
            Pantry.OnHand("marinara sauce", 15.0, "oz"),
        ),
    )

    @Test fun partialAmountIsNotCovered() {
        val l = Pantry.check(line("1 block (8 oz) cream cheese"), cabinet)
        assertEquals(Stock.Cover.SOME, l.cover)
        assertFalse(l.covered)
        assertEquals(4.0, l.have!!.quantity!!, 1e-9)
    }

    @Test fun enoughAndOnHandAreCovered() {
        assertTrue(Pantry.check(line("1 jar (15 oz) marinara sauce"), cabinet).covered)
        assertTrue(Pantry.check(line("1 tsp kosher salt"), cabinet).covered)
        assertTrue(Pantry.check(line("1 cup water"), cabinet).covered)
        assertNull(Pantry.check(line("2 lb chicken"), cabinet).cover)
    }

    @Test fun readinessCounts() {
        val r = Pantry.readiness(listOf(line("1 tsp salt"), line("2 lb chicken"), line("4 oz cream cheese")), cabinet)
        assertEquals(2, r.have)
        assertEquals(1, r.missing)
        assertFalse(r.ready)
    }
}
