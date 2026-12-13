package dev.azrael.grocery.data

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.Query
import kotlinx.coroutines.flow.Flow

@Dao
interface PurchaseDao {
    @Insert
    suspend fun insert(purchase: Purchase): Long

    /** The price paid the last time this item was bought with a price. */
    @Query("SELECT price FROM purchases WHERE `key` = :key AND price IS NOT NULL ORDER BY boughtAt DESC LIMIT 1")
    suspend fun lastPrice(key: String): Double?

    /**
     * Items bought most often, each with the name, section and amount of its latest purchase.
     * Only purchases from the last [since] epoch millis count.
     */
    @Query(
        "SELECT p.`key` AS `key`, p.name AS name, p.category AS category, p.quantity AS quantity, p.unit AS unit, " +
            "c.times AS times, c.lastBought AS lastBought FROM purchases p " +
            "JOIN (SELECT `key`, COUNT(*) AS times, MAX(boughtAt) AS lastBought, MAX(id) AS lastId " +
            "FROM purchases WHERE boughtAt >= :since GROUP BY `key`) c ON p.id = c.lastId " +
            "ORDER BY c.times DESC, c.lastBought DESC LIMIT :limit",
    )
    fun observeUsual(since: Long, limit: Int): Flow<List<Usual>>

    /** Total spent on lines with a price, from [since] epoch millis. */
    @Query("SELECT COALESCE(SUM(price), 0) FROM purchases WHERE boughtAt >= :since AND price IS NOT NULL")
    fun observeSpent(since: Long): Flow<Double>
}
