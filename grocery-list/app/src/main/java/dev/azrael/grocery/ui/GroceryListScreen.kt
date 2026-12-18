package dev.azrael.grocery.ui

import android.content.Intent
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Kitchen
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Restaurant
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.ShoppingCart
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Surface
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.azrael.grocery.data.GroceryItem
import dev.azrael.grocery.parse.Money
import dev.azrael.grocery.parse.ShareList
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
fun GroceryListScreen(
    vm: GroceryViewModel,
    onAddRecipe: () -> Unit,
    onOpenCabinet: () -> Unit,
    onCheckForUpdates: () -> Unit,
    onOpenStoreLayout: () -> Unit,
    versionLabel: String,
    claudeEnabled: Boolean = false,
    onAskClaude: () -> Unit = {},
    onOpenSodium: () -> Unit = {},
    onClaudeSettings: () -> Unit = {},
) {
    val items by vm.items.collectAsStateWithLifecycle()
    val storeOrder by vm.layout.order.collectAsStateWithLifecycle()
    var editing by remember { mutableStateOf<GroceryItem?>(null) }
    var adding by remember { mutableStateOf(false) }
    var menuOpen by remember { mutableStateOf(false) }
    var confirmClearAll by remember { mutableStateOf(false) }
    var confirmBought by remember { mutableStateOf(false) }
    val usual by vm.usual.collectAsStateWithLifecycle()
    val context = LocalContext.current

    // The last item went in the cart: ask once whether it was all bought, so it moves to the Cabinet.
    val left = items?.count { !it.checked }
    val inCartCount = items?.count { it.checked } ?: 0
    var askedForTrip by remember { mutableStateOf(false) }
    LaunchedEffect(left, inCartCount) {
        if (left == 0 && inCartCount > 0 && !askedForTrip) {
            askedForTrip = true
            confirmBought = true
        }
        if (left != null && left > 0) askedForTrip = false
    }

    fun shareList() {
        val text = ShareList.text(
            items.orEmpty().filter { !it.checked }.map { ShareList.Line(it.categoryEnum, it.amountLabel, it.name, it.note) },
            storeOrder,
        )
        if (text.isEmpty()) return
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, text)
        }
        context.startActivity(Intent.createChooser(send, "Share grocery list"))
    }
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()

    fun deleteWithUndo(item: GroceryItem) {
        vm.delete(item)
        scope.launch {
            snackbar.currentSnackbarData?.dismiss()
            val result = snackbar.showSnackbar("Removed ${item.name}", actionLabel = "Undo", withDismissAction = true)
            if (result == SnackbarResult.ActionPerformed) vm.restore(item)
        }
    }

    fun showMoved(moved: Int) {
        scope.launch {
            snackbar.currentSnackbarData?.dismiss()
            snackbar.showSnackbar(
                if (moved == 1) "1 item moved to the Cabinet" else "$moved items moved to the Cabinet",
                actionLabel = "Open",
                withDismissAction = true,
            ).let { if (it == SnackbarResult.ActionPerformed) onOpenCabinet() }
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Grocery List") },
                actions = {
                    IconButton(onClick = { shareList() }, enabled = items.orEmpty().any { !it.checked }) {
                        Icon(Icons.Default.Share, "Share the list")
                    }
                    IconButton(onClick = { adding = true }) { Icon(Icons.Default.Add, "Add item") }
                    Box {
                        IconButton(onClick = { menuOpen = true }) { Icon(Icons.Default.MoreVert, "More") }
                        DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                            DropdownMenuItem(
                                text = { Text("Sodium tracker") },
                                onClick = {
                                    menuOpen = false
                                    onOpenSodium()
                                },
                            )
                            HorizontalDivider()
                            DropdownMenuItem(
                                text = { Text("Confirm bought items") },
                                onClick = {
                                    menuOpen = false
                                    confirmBought = true
                                },
                                enabled = items.orEmpty().any { it.checked },
                            )
                            DropdownMenuItem(
                                text = { Text("Share list") },
                                onClick = {
                                    menuOpen = false
                                    shareList()
                                },
                                enabled = items.orEmpty().any { !it.checked },
                            )
                            DropdownMenuItem(
                                text = { Text("Remove checked items") },
                                onClick = {
                                    menuOpen = false
                                    vm.clearChecked()
                                },
                            )
                            DropdownMenuItem(
                                text = { Text("Uncheck everything") },
                                onClick = {
                                    menuOpen = false
                                    vm.uncheckAll()
                                },
                            )
                            DropdownMenuItem(
                                text = { Text("Clear whole list") },
                                onClick = {
                                    menuOpen = false
                                    confirmClearAll = true
                                },
                            )
                            DropdownMenuItem(
                                text = { Text("Store layout") },
                                onClick = {
                                    menuOpen = false
                                    onOpenStoreLayout()
                                },
                            )
                            HorizontalDivider()
                            if (claudeEnabled) {
                                DropdownMenuItem(
                                    text = { Text("Ask AI for a recipe") },
                                    onClick = {
                                        menuOpen = false
                                        onAskClaude()
                                    },
                                )
                            }
                            DropdownMenuItem(
                                text = { Text("AI settings") },
                                onClick = {
                                    menuOpen = false
                                    onClaudeSettings()
                                },
                            )
                            DropdownMenuItem(
                                text = { Text("Check for updates") },
                                onClick = {
                                    menuOpen = false
                                    onCheckForUpdates()
                                },
                            )
                            DropdownMenuItem(
                                text = {
                                    Text(
                                        versionLabel,
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                },
                                onClick = { menuOpen = false },
                                enabled = false,
                            )
                        }
                    }
                },
            )
        },
        floatingActionButton = {
            ExtendedFloatingActionButton(
                onClick = onAddRecipe,
                icon = { Icon(Icons.Default.Restaurant, null) },
                text = { Text("Add recipe") },
            )
        },
        snackbarHost = { SnackbarHost(snackbar) },
    ) { padding ->
        val list = items
        when {
            list == null -> Box(Modifier.fillMaxSize())
            list.isEmpty() -> EmptyState(Modifier.padding(padding))
            else -> {
                val open = list.filter { !it.checked }
                    .groupBy { it.categoryEnum }
                    .toSortedMap(compareBy { storeOrder.rank(it) })
                val done = list.filter { it.checked }
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(
                        top = padding.calculateTopPadding(),
                        bottom = padding.calculateBottomPadding() + 96.dp,
                    ),
                ) {
                    item(key = "progress") {
                        TripProgress(
                            left = list.count { !it.checked },
                            total = list.size,
                            estimate = list.mapNotNull { it.price }.takeIf { it.isNotEmpty() }?.sum(),
                            priced = list.count { it.price != null },
                        )
                    }
                    open.forEach { (category, rows) ->
                        stickyHeader(key = "h_${category.name}") { SectionHeader(storeOrder.header(category)) }
                        items(rows, key = { it.id }) { item ->
                            SwipeableRow(
                                item = item,
                                onToggle = { vm.toggle(item) },
                                onEdit = { editing = item },
                                onDelete = { deleteWithUndo(item) },
                                modifier = Modifier.animateItem(),
                            )
                        }
                    }
                    if (done.isNotEmpty()) {
                        stickyHeader(key = "h_done") { SectionHeader("In cart (${done.size})") }
                        item(key = "confirm") {
                            Button(
                                onClick = { confirmBought = true },
                                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp),
                            ) {
                                Icon(Icons.Default.Kitchen, null, modifier = Modifier.padding(end = 8.dp))
                                Text("Bought these? Put them in the Cabinet")
                            }
                        }
                        items(done, key = { it.id }) { item ->
                            SwipeableRow(
                                item = item,
                                onToggle = { vm.toggle(item) },
                                onEdit = { editing = item },
                                onDelete = { deleteWithUndo(item) },
                                modifier = Modifier.animateItem(),
                            )
                        }
                    }
                }
            }
        }
    }

    if (adding) {
        ItemDialog(
            initial = null,
            onDismiss = { adding = false },
            usual = usual.filter { u -> items.orEmpty().none { !it.checked && it.key == u.key } },
            onSave = { name, q, unit, category, note, price ->
                adding = false
                vm.addManual(name, q, unit, note, category?.name, price)
            },
        )
    }
    editing?.let { item ->
        ItemDialog(
            initial = item,
            onDismiss = { editing = null },
            onSave = { name, q, unit, category, note, price ->
                editing = null
                vm.edit(
                    item,
                    item.copy(
                        name = name,
                        quantity = q,
                        unit = unit,
                        category = (category ?: item.categoryEnum).name,
                        note = note,
                        price = price,
                    ),
                )
            },
        )
    }
    val inCart = items.orEmpty().filter { it.checked }
    if (confirmBought && inCart.isNotEmpty()) {
        run {
            ConfirmBoughtDialog(
                inCart = inCart,
                onDismiss = { confirmBought = false },
                onConfirm = { ids ->
                    confirmBought = false
                    vm.confirmBought(ids) { moved -> showMoved(moved) }
                },
            )
        }
    }
    if (confirmClearAll) {
        AlertDialog(
            onDismissRequest = { confirmClearAll = false },
            title = { Text("Clear the whole list?") },
            text = { Text("This removes every item, checked or not.") },
            confirmButton = {
                TextButton(onClick = {
                    confirmClearAll = false
                    vm.clearAll()
                }) { Text("Clear") }
            },
            dismissButton = { TextButton(onClick = { confirmClearAll = false }) { Text("Cancel") } },
        )
    }
}

/** How far through the shop you are, and roughly what it costs when lines have prices. */
@Composable
private fun TripProgress(left: Int, total: Int, estimate: Double? = null, priced: Int = 0) {
    val done = total - left
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
    ) {
        Column(Modifier.padding(horizontal = 20.dp, vertical = 16.dp)) {
            Row(verticalAlignment = Alignment.Bottom) {
                Text(
                    if (left == 0) "All in the cart" else "$left to grab",
                    style = MaterialTheme.typography.headlineSmall,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    "$done of $total",
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.onPrimaryContainer.copy(alpha = 0.75f),
                )
            }
            LinearProgressIndicator(
                progress = { if (total == 0) 0f else done.toFloat() / total },
                modifier = Modifier.fillMaxWidth().padding(top = 12.dp).height(8.dp),
                trackColor = MaterialTheme.colorScheme.surface.copy(alpha = 0.6f),
            )
            if (estimate != null) {
                Text(
                    "About ${Money.format(estimate)}" + if (priced < total) " ($priced of $total items priced)" else "",
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.onPrimaryContainer.copy(alpha = 0.75f),
                    modifier = Modifier.padding(top = 8.dp),
                )
            }
        }
    }
}

@Composable
private fun SectionHeader(label: String) {
    Surface(color = MaterialTheme.colorScheme.background, modifier = Modifier.fillMaxWidth()) {
        Row(
            Modifier.padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                label.uppercase(),
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.primary,
                modifier = Modifier
                    .background(MaterialTheme.colorScheme.primaryContainer, MaterialTheme.shapes.small)
                    .padding(horizontal = 10.dp, vertical = 4.dp),
            )
            HorizontalDivider(Modifier.padding(start = 10.dp).weight(1f), color = MaterialTheme.colorScheme.outlineVariant)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SwipeableRow(
    item: GroceryItem,
    onToggle: () -> Unit,
    onEdit: () -> Unit,
    onDelete: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val state = rememberSwipeToDismissBoxState()
    LaunchedEffect(state.currentValue) {
        if (state.currentValue == SwipeToDismissBoxValue.EndToStart) onDelete()
    }
    SwipeToDismissBox(
        state = state,
        modifier = modifier,
        enableDismissFromStartToEnd = false,
        backgroundContent = {
            Box(
                Modifier
                    .fillMaxSize()
                    .background(MaterialTheme.colorScheme.errorContainer)
                    .padding(horizontal = 24.dp),
                contentAlignment = Alignment.CenterEnd,
            ) {
                Icon(Icons.Default.Delete, "Delete", tint = MaterialTheme.colorScheme.onErrorContainer)
            }
        },
    ) {
        ItemRow(item, onToggle, onEdit)
    }
}

@Composable
private fun ItemRow(item: GroceryItem, onToggle: () -> Unit, onEdit: () -> Unit) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Surface(
        color = if (item.checked) MaterialTheme.colorScheme.background else MaterialTheme.colorScheme.surfaceContainerLow,
        shape = MaterialTheme.shapes.medium,
        modifier = Modifier.padding(horizontal = 12.dp, vertical = 3.dp),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clickable(onClick = onToggle)
                .padding(start = 4.dp, end = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Checkbox(checked = item.checked, onCheckedChange = { onToggle() })
            Column(Modifier.weight(1f).padding(vertical = 10.dp)) {
                Text(
                    buildAnnotatedString {
                        val amount = item.amountLabel
                        if (amount.isNotEmpty()) {
                            withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(amount) }
                            append("  ")
                        }
                        append(item.name)
                    },
                    style = MaterialTheme.typography.bodyLarge,
                    textDecoration = if (item.checked) TextDecoration.LineThrough else null,
                    color = if (item.checked) muted else MaterialTheme.colorScheme.onSurface,
                )
                item.note?.let {
                    Text(it, style = MaterialTheme.typography.bodySmall, color = muted)
                }
                item.sources?.let {
                    Text("For: $it", style = MaterialTheme.typography.labelSmall, color = muted)
                }
                item.price?.let {
                    Text(Money.format(it), style = MaterialTheme.typography.labelSmall, color = muted)
                }
            }
            IconButton(onClick = onEdit) { Icon(Icons.Default.Edit, "Edit ${item.name}", tint = muted) }
        }
    }
}

@Composable
private fun EmptyState(modifier: Modifier = Modifier) {
    Column(
        modifier = modifier.fillMaxSize().padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(
            Icons.Default.ShoppingCart,
            null,
            modifier = Modifier.size(64.dp),
            tint = MaterialTheme.colorScheme.primary,
        )
        Text(
            "Your list is empty",
            style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.padding(top = 16.dp),
        )
        Text(
            "Tap Add recipe to paste a recipe, or + to add a single item. " +
                "You can also share recipe text to this app from your browser.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(top = 8.dp),
        )
    }
}
