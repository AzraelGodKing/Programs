package dev.azrael.grocery.data

import androidx.room.ColumnInfo
import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey
import dev.azrael.grocery.barcode.SodiumLevel
import dev.azrael.grocery.parse.Amount
import dev.azrael.grocery.parse.Category
import dev.azrael.grocery.parse.Stock

/** Something already at home. Recipe ingredients that match a Cabinet item start unticked. */
@Entity(tableName = "cabinet_items", indices = [Index(value = ["key"], unique = true)])
data class CabinetItem(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val name: String,
    /** Normalized name; see NameKey. One Cabinet line per key. */
    val key: String,
    /** Category enum name. */
    val category: String = Category.OTHER.name,
    val addedAt: Long = System.currentTimeMillis(),
    /** Best-before date as an epoch day (LocalDate.toEpochDay), or null when not set. See Expiry. */
    val expiresOn: Long? = null,
    /** Set when the item was added by scanning its barcode. */
    val barcode: String? = null,
    /** From the product label, when scanned. */
    val sodiumMgPerServing: Int? = null,
    val sodiumMgPer100g: Int? = null,
    val potassiumMgPerServing: Int? = null,
    val servingSize: String? = null,
    /** How much is left, in the unit it was bought in (see Stock); null when not tracked. */
    val quantity: Double? = null,
    val unit: String? = null,
    /** The amount right after the last restock, for "running low"; same unit as [quantity]. */
    val fullQuantity: Double? = null,
    /** Goes back on the grocery list by itself when it runs low or is used up. */
    @ColumnInfo(defaultValue = "0") val staple: Boolean = false,
) {
    val amount: Amount get() = Amount(quantity, unit)

    /** "4 oz", or "" when the amount isn't tracked. */
    val amountLabel: String get() = Stock.label(quantity, unit)

    val isLow: Boolean get() = Stock.isLow(quantity, fullQuantity)

    val categoryEnum: Category get() = Category.fromName(category)

    /** Null when the sodium isn't known (added by hand). */
    val sodiumLevel: SodiumLevel? get() = SodiumLevel.of(sodiumMgPerServing, sodiumMgPer100g)
}
