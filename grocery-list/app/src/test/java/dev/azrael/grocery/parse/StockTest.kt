package dev.azrael.grocery.parse

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StockTest {
    private fun line(text: String) = IngredientParser.parseLine(text)!!
    private fun amount(text: String) = line(text).let { Stock.amountOf(it.quantity, it.unit, it.note) }

    @Test fun packageSizeBecomesTheAmount() {
        val a = amount("1 block (8 oz) cream cheese")
        assertEquals(8.0, a.quantity!!, 1e-9)
        assertEquals("oz", a.unit)
    }

    @Test fun countOfPackagesMultipliesTheSize() {
        val a = amount("2 cans (15 oz) black beans")
        assertEquals(30.0, a.quantity!!, 1e-9)
        assertEquals("oz", a.unit)
    }

    @Test fun measuredAmountStaysAsWritten() {
        val a = amount("2 cups milk")
        assertEquals(2.0, a.quantity!!, 1e-9)
        assertEquals("cup", a.unit)
    }

    @Test fun creamCheeseHalfUsedLeavesHalf() {
        val use = Stock.use(Amount(8.0, "oz"), amount("4 oz cream cheese"))
        assertTrue(use is Stock.Use.Left)
        val left = (use as Stock.Use.Left).remaining
        assertEquals(4.0, left.quantity!!, 1e-9)
        assertEquals("oz", left.unit)
    }

    @Test fun usingAcrossUnitsConverts() {
        val use = Stock.use(Amount(1.0, "lb"), Amount(4.0, "oz")) as Stock.Use.Left
        assertEquals(0.75, use.remaining.quantity!!, 1e-9)
        assertEquals("lb", use.remaining.unit)
        assertEquals("12 oz", Stock.label(use.remaining.quantity, use.remaining.unit))
    }

    @Test fun usingItAllIsUsedUp() {
        assertEquals(Stock.Use.UsedUp, Stock.use(Amount(8.0, "oz"), amount("1 block (8 oz) cream cheese")))
        assertEquals(Stock.Use.UsedUp, Stock.use(Amount(1.0, "cup"), Amount(2.0, "cup")))
    }

    @Test fun unknownAmountsChangeNothing() {
        assertEquals(Stock.Use.NotTracked, Stock.use(Amount(null, null), Amount(1.0, "tsp")))
        assertEquals(Stock.Use.NoAmount, Stock.use(Amount(1.0, "lb"), Amount(null, null)))
        assertEquals(Stock.Use.CantCompare, Stock.use(Amount(2.0, "can"), Amount(1.0, "lb")))
    }

    @Test fun countsSubtract() {
        val use = Stock.use(Amount(12.0, null), amount("3 large eggs")) as Stock.Use.Left
        assertEquals(9.0, use.remaining.quantity!!, 1e-9)
    }

    @Test fun restockAddsInTheKeptUnit() {
        val a = Stock.restock(Amount(4.0, "oz"), Amount(1.0, "lb"))
        assertEquals(20.0, a.quantity!!, 1e-9)
        assertEquals("oz", a.unit)
        assertEquals(8.0, Stock.restock(null, Amount(8.0, "oz")).quantity!!, 1e-9)
        assertEquals("can", Stock.restock(Amount(4.0, "oz"), Amount(2.0, "can")).unit)
    }

    @Test fun lowAtAQuarter() {
        assertTrue(Stock.isLow(2.0, 8.0))
        assertFalse(Stock.isLow(4.0, 8.0))
        assertFalse(Stock.isLow(null, 8.0))
        assertFalse(Stock.isLow(1.0, null))
    }

    @Test fun coverage() {
        assertEquals(Stock.Cover.ENOUGH, Stock.covers(Amount(8.0, "oz"), Amount(4.0, "oz")))
        assertEquals(Stock.Cover.SOME, Stock.covers(Amount(4.0, "oz"), Amount(8.0, "oz")))
        assertEquals(Stock.Cover.ON_HAND, Stock.covers(Amount(null, null), Amount(8.0, "oz")))
        assertEquals(Stock.Cover.ON_HAND, Stock.covers(Amount(1.0, "jar"), Amount(8.0, "oz")))
    }

    @Test fun tidyLabels() {
        assertEquals("4 oz", Stock.label(0.25, "lb"))
        assertEquals("1 1/2 tsp", Stock.label(0.5, "tbsp"))
        assertEquals("2 tbsp", Stock.label(0.125, "cup"))
        assertEquals("", Stock.label(null, null))
    }

    @Test fun packageSizeIgnoresCounts() {
        assertNull(Stock.packageSize("2 cloves"))
        assertEquals("fl oz", Stock.packageSize("12 fl oz")!!.unit)
    }

    @Test fun planUsesEachLineInTurn() {
        val cabinet = listOf(
            Stock.Item(1, "cream cheese", "Cream cheese", 8.0, "oz"),
            Stock.Item(2, "garlic", "Garlic", 10.0, "clove"),
            Stock.Item(3, "salt", "Salt", null, null),
        )
        val ingredients = listOf(
            line("4 oz cream cheese, softened"),
            line("3 cloves garlic, minced"),
            line("2 cloves garlic"),
            line("1 tsp salt"),
            line("1 lb chicken breast"),
        )
        val steps = Stock.planCooking(ingredients, cabinet)
        assertEquals(4, steps.size)
        val final = Stock.finalUses(steps)
        assertEquals(4.0, (final[1] as Stock.Use.Left).remaining.quantity!!, 1e-9)
        assertEquals(5.0, (final[2] as Stock.Use.Left).remaining.quantity!!, 1e-9)
        assertEquals(Stock.Use.NotTracked, final[3])
    }

    @Test fun planStopsAtUsedUp() {
        val cabinet = listOf(Stock.Item(1, "milk", "Milk", 1.0, "cup"))
        val steps = Stock.planCooking(listOf(line("1 cup milk"), line("2 tbsp milk")), cabinet)
        assertEquals(1, steps.size)
        assertEquals(Stock.Use.UsedUp, steps[0].use)
    }
}
