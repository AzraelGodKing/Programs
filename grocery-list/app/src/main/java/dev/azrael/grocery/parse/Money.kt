package dev.azrael.grocery.parse

import java.text.NumberFormat
import java.util.Currency
import java.util.Locale

/** Prices on list lines, in the phone's currency. Plain Kotlin so it has tests. */
object Money {
    private val currency: Currency = runCatching { Currency.getInstance(Locale.getDefault()) }.getOrDefault(Currency.getInstance("USD"))

    /** "$", "£", "€"... */
    val symbol: String get() = currency.getSymbol(Locale.getDefault())

    /** Reads "3.49", "$3.49", "3,49" or " 12 "; null when it isn't a price. */
    fun parse(text: String): Double? {
        val clean = text.trim().removePrefix(symbol).replace(Regex("[^0-9.,]"), "")
        if (clean.isEmpty()) return null
        // One comma and no dot is a decimal comma (3,49); otherwise commas group thousands.
        val normal = if (clean.count { it == ',' } == 1 && '.' !in clean && clean.substringAfter(',').length <= 2) {
            clean.replace(',', '.')
        } else {
            clean.replace(",", "")
        }
        return normal.toDoubleOrNull()?.takeIf { it >= 0 && it < 100_000 }
    }

    /** "$3.49" in the phone's format. */
    fun format(amount: Double): String = NumberFormat.getCurrencyInstance().apply { currency = this@Money.currency }.format(amount)

    /** "3.49" for an edit box. */
    fun plain(amount: Double): String = String.format(Locale.US, "%.2f", amount)
}
