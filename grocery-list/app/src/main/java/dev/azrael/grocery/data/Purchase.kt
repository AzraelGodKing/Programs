package dev.azrael.grocery.data

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

/** One line you confirmed you bought: for Buy again suggestions and remembering prices. */
@Entity(tableName = "purchases", indices = [Index("key")])
data class Purchase(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    /** NameKey key. */
    val key: String,
    val name: String,
    /** Category enum name. */
    val category: String,
    val quantity: Double? = null,
    val unit: String? = null,
    val price: Double? = null,
    val boughtAt: Long = System.currentTimeMillis(),
)

/** Something you buy often, for the Buy again suggestions. */
data class Usual(
    val key: String,
    val name: String,
    val category: String,
    val quantity: Double?,
    val unit: String?,
    val times: Int,
    val lastBought: Long,
)
