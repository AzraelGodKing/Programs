package dev.azrael.grocery.parse

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class MoneyTest {
    @Test fun readsPrices() {
        assertEquals(3.49, Money.parse("3.49")!!, 1e-9)
        assertEquals(3.49, Money.parse(Money.symbol + "3.49")!!, 1e-9)
        assertEquals(3.49, Money.parse("3,49")!!, 1e-9)
        assertEquals(1234.5, Money.parse("1,234.50")!!, 1e-9)
        assertEquals(12.0, Money.parse(" 12 ")!!, 1e-9)
    }

    @Test fun rejectsNonPrices() {
        assertNull(Money.parse(""))
        assertNull(Money.parse("abc"))
    }

    @Test fun plainHasTwoDecimals() {
        assertEquals("3.50", Money.plain(3.5))
    }
}
