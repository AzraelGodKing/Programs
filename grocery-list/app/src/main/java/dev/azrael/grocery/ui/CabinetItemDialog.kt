package dev.azrael.grocery.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import dev.azrael.grocery.data.CabinetItem
import dev.azrael.grocery.parse.Quantities
import dev.azrael.grocery.parse.Stock
import dev.azrael.grocery.parse.Units
import java.time.LocalDate
import dev.azrael.grocery.parse.Expiry

/** A Cabinet item's details: how much is left, whether it's a staple, and its expiry date. */
@Composable
fun CabinetItemDialog(
    item: CabinetItem,
    onDismiss: () -> Unit,
    onSave: (quantity: Double?, unit: String?, staple: Boolean) -> Unit,
    onSetExpiry: () -> Unit,
) {
    var qty by remember { mutableStateOf(item.quantity?.let { Quantities.format(it) }.orEmpty()) }
    var unit by remember { mutableStateOf(item.unit.orEmpty()) }
    var staple by remember { mutableStateOf(item.staple) }
    val parsedQty = qty.trim().takeIf { it.isNotEmpty() }?.let { Quantities.parse(Quantities.normalizeFractions(it)) }
    val qtyInvalid = qty.isNotBlank() && parsedQty == null

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(item.name) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "How much is left? Recipes you mark as cooked take their amounts off this. Leave it empty to not track it.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = qty,
                        onValueChange = { qty = it },
                        label = { Text("Left") },
                        placeholder = { Text("8") },
                        isError = qtyInvalid,
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        modifier = Modifier.weight(1f),
                    )
                    OutlinedTextField(
                        value = unit,
                        onValueChange = { unit = it },
                        label = { Text("Unit") },
                        placeholder = { Text("oz") },
                        singleLine = true,
                        modifier = Modifier.weight(1f),
                    )
                }
                if (item.fullQuantity != null && item.quantity != null) {
                    Text(
                        "Bought ${Stock.label(item.fullQuantity, item.unit)}" + if (item.isLow) " · running low" else "",
                        style = MaterialTheme.typography.bodySmall,
                        color = if (item.isLow) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Row(
                    Modifier.fillMaxWidth().clickable { staple = !staple },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text("Staple", style = MaterialTheme.typography.bodyLarge)
                        Text(
                            "Goes back on the grocery list by itself when it runs low or out.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Switch(checked = staple, onCheckedChange = { staple = it })
                }
                OutlinedButton(onClick = onSetExpiry, modifier = Modifier.fillMaxWidth()) {
                    Text(item.expiresOn?.let { Expiry.label(it, LocalDate.now()) } ?: "Set an expiry date")
                }
            }
        },
        confirmButton = {
            TextButton(
                enabled = !qtyInvalid,
                onClick = {
                    val u = unit.trim().takeIf { it.isNotEmpty() }?.let { Units.lookup(it) ?: it }
                    onSave(parsedQty, if (parsedQty == null) null else u, staple)
                },
            ) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
