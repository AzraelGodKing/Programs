package dev.azrael.grocery.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import dev.azrael.grocery.data.GroceryItem
import dev.azrael.grocery.parse.Money
import dev.azrael.grocery.parse.ShelfLife
import dev.azrael.grocery.parse.Stock

/**
 * "Did you buy these?" Every line in the cart starts ticked; untick anything you didn't get and it
 * stays in the cart. Confirmed lines go into the Cabinet with their amount and a best-before guess.
 */
@Composable
fun ConfirmBoughtDialog(
    inCart: List<GroceryItem>,
    onDismiss: () -> Unit,
    onConfirm: (Set<Long>) -> Unit,
) {
    var skipped by remember { mutableStateOf(emptySet<Long>()) }
    val chosen = inCart.filter { it.id !in skipped }
    val total = chosen.mapNotNull { it.price }.takeIf { it.isNotEmpty() }?.sum()
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Did you buy these?") },
        text = {
            Column {
                Text(
                    "Ticked items move from the cart into your Cabinet with their amounts, so recipes can use them up." +
                        (total?.let { " Total: ${Money.format(it)}." } ?: ""),
                    style = MaterialTheme.typography.bodyMedium,
                )
                LazyColumn(Modifier.heightIn(max = 360.dp).padding(top = 8.dp)) {
                    items(inCart, key = { it.id }) { item ->
                        val on = item.id !in skipped
                        val toggle = { skipped = if (on) skipped + item.id else skipped - item.id }
                        Row(
                            Modifier.fillMaxWidth().clickable(onClick = toggle),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Checkbox(checked = on, onCheckedChange = { toggle() })
                            Column(Modifier.padding(vertical = 4.dp)) {
                                val stocked = Stock.amountOf(item.quantity, item.unit, item.note)
                                Text(
                                    listOf(Stock.label(stocked.quantity, stocked.unit), item.name)
                                        .filter { it.isNotEmpty() }.joinToString(" "),
                                    style = MaterialTheme.typography.bodyLarge,
                                )
                                val details = listOfNotNull(
                                    ShelfLife.days(item.name, item.categoryEnum)?.let { "keeps about ${daysLabel(it)}" },
                                    item.price?.let { Money.format(it) },
                                )
                                if (details.isNotEmpty()) {
                                    Text(
                                        details.joinToString(" · "),
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = { onConfirm(chosen.map { it.id }.toSet()) }, enabled = chosen.isNotEmpty()) {
                Text(if (chosen.size == 1) "Bought 1 item" else "Bought ${chosen.size} items")
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Not yet") } },
    )
}

private fun daysLabel(days: Int): String = when {
    days == 1 -> "1 day"
    days < 14 -> "$days days"
    days < 60 -> "${days / 7} weeks"
    else -> "${days / 30} months"
}
