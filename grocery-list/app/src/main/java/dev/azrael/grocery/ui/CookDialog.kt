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
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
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
import dev.azrael.grocery.data.CabinetItem
import dev.azrael.grocery.data.GroceryRepository
import dev.azrael.grocery.data.MealPlanEntry
import dev.azrael.grocery.parse.ParsedIngredient
import dev.azrael.grocery.parse.Stock
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * "Cooked it": shows what the recipe takes out of the Cabinet ("Cream cheese: 8 oz → 4 oz left"),
 * lets you untick anything you didn't use, and can put the leftovers in the Cabinet.
 */
@Composable
fun CookDialog(
    title: String,
    /** Already scaled to the servings cooked. */
    ingredients: List<ParsedIngredient>,
    cabinet: List<CabinetItem>,
    vm: GroceryViewModel,
    planned: MealPlanEntry? = null,
    onDismiss: () -> Unit,
    onCooked: (GroceryRepository.CookResult) -> Unit,
) {
    val steps = remember(ingredients, cabinet) {
        Stock.planCooking(ingredients, cabinet.map { Stock.Item(it.id, it.key, it.name, it.quantity, it.unit) })
    }
    var skipped by remember { mutableStateOf(emptySet<Long>()) }
    var leftovers by remember { mutableStateOf(false) }
    val changing = steps.filter { it.use is Stock.Use.Left || it.use == Stock.Use.UsedUp }
    val unchanged = steps.filter { s -> changing.none { it.item.id == s.item.id } }.distinctBy { it.item.id }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Cooked $title?") },
        text = {
            LazyColumn(Modifier.heightIn(max = 420.dp)) {
                item {
                    Text(
                        if (changing.isEmpty()) {
                            "Nothing in your Cabinet has an amount this recipe uses. Give Cabinet items an amount " +
                                "(tap one in the Cabinet) and cooking will take it off."
                        } else {
                            "This comes out of your Cabinet. Untick anything you didn't use."
                        },
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
                items(changing.map { it.item.id }.distinct(), key = { it }) { id ->
                    val itemSteps = changing.filter { it.item.id == id }
                    val first = itemSteps.first()
                    val last = itemSteps.last()
                    val on = id !in skipped
                    val toggle = { skipped = if (on) skipped + id else skipped - id }
                    Row(Modifier.fillMaxWidth().clickable(onClick = toggle), verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(checked = on, onCheckedChange = { toggle() })
                        Column(Modifier.padding(vertical = 4.dp)) {
                            Text(first.item.name, style = MaterialTheme.typography.bodyLarge)
                            val before = Stock.label(first.before.quantity, first.before.unit)
                            val after = when (val u = last.use) {
                                is Stock.Use.Left -> "${Stock.label(u.remaining.quantity, u.remaining.unit)} left"
                                else -> "used up"
                            }
                            Text(
                                "$before → $after · for ${itemSteps.joinToString(", ") { it.ingredient }}",
                                style = MaterialTheme.typography.bodySmall,
                                color = if (last.use ==
                                    Stock.Use.UsedUp
                                ) {
                                    MaterialTheme.colorScheme.error
                                } else {
                                    MaterialTheme.colorScheme.onSurfaceVariant
                                },
                            )
                        }
                    }
                }
                if (unchanged.isNotEmpty()) {
                    item {
                        Text(
                            "Also from your Cabinet, amount not tracked: " + unchanged.joinToString(", ") { it.item.name },
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(top = 8.dp),
                        )
                    }
                }
                item {
                    HorizontalDivider(Modifier.padding(vertical = 8.dp))
                    Row(
                        Modifier.fillMaxWidth().clickable { leftovers = !leftovers },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Checkbox(checked = leftovers, onCheckedChange = { leftovers = it })
                        Text("Put the leftovers in the Cabinet (use within 4 days)", style = MaterialTheme.typography.bodyMedium)
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                val uses = Stock.finalUses(steps.filter { it.item.id !in skipped })
                vm.cook(uses, if (leftovers) title else null, planned, onCooked)
                onDismiss()
            }) { Text("Cooked it") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

/** The message after cooking, with a button to buy again what was used up. */
fun showCookResult(
    result: GroceryRepository.CookResult,
    snackbar: SnackbarHostState,
    scope: CoroutineScope,
    vm: GroceryViewModel,
) {
    scope.launch {
        snackbar.currentSnackbarData?.dismiss()
        val parts = buildList {
            add(if (result.updated + result.usedUp.size + result.restocked.size == 0) "Cooked" else "Cabinet updated")
            if (result.usedUp.isNotEmpty()) add("used up ${result.usedUp.joinToString(", ") { it.name }}")
            if (result.restocked.isNotEmpty()) add("added staples to the list: ${result.restocked.joinToString(", ")}")
        }
        val action = snackbar.showSnackbar(
            parts.joinToString("; "),
            actionLabel = if (result.usedUp.isNotEmpty()) "Add to list" else null,
            withDismissAction = true,
        )
        if (action == SnackbarResult.ActionPerformed) vm.usedUpToList(result.usedUp)
    }
}
