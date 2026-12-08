  /* --- table-edit: 单元格编辑期间冻结表格列宽 --- */
  /*
   * Vditor 在每次 input 时都会重建单元格所在的块，并清掉子元素的 class/style。
   * 如果这时按内容重新分配列宽，整张表会随着字符数每按一次键就重排一次。
   * 因此进入单元格时先冻结当前列宽，输入后再同步贴回；离开单元格时再重新自适应。
   */
  const tableEditState = new WeakMap();
  const watchedTableRoots = new WeakSet();

  function editTables(root) {
    return Array.from(root?.querySelectorAll?.(".vditor-ir table") || []);
  }

  function applyTableEditLayout(table, state) {
    if (!table) return;
    table.classList.add("molan-table--wide", "molan-table--editing");
    table.style.setProperty("--molan-table-width", `${state.width}px`);
    state.columns.forEach((width, index) => {
      table.style.setProperty(`--molan-col-${index + 1}`, `${width}px`);
    });
  }

  function captureTableEditLayout(root, table) {
    if (!root || !table || !table.closest(".vditor-ir")) return null;
    const cells = Array.from(table.rows[0]?.cells || []).slice(0, 12);
    if (!cells.length) return null;
    const state = {
      index: editTables(root).indexOf(table),
      tableCount: editTables(root).length,
      columnCount: table.rows[0].cells.length,
      width: table.getBoundingClientRect().width,
      columns: cells.map((cell) => cell.getBoundingClientRect().width),
    };
    tableEditState.set(root, state);
    applyTableEditLayout(table, state);
    return state;
  }

  function restoreTableEditLayout(root) {
    const state = tableEditState.get(root);
    if (!state) return false;
    const tables = editTables(root);
    const table = tables[state.index];
    if (
      tables.length !== state.tableCount
      || !table
      || (table.rows[0]?.cells.length || 0) !== state.columnCount
    ) {
      tableEditState.delete(root);
      return false;
    }
    applyTableEditLayout(table, state);
    return true;
  }

  function resetTableEditLayout(root) {
    const state = tableEditState.get(root);
    if (!state) return;
    tableEditState.delete(root);
    const table = root.querySelector?.(".vditor-ir table.molan-table--editing")
      || editTables(root)[state.index];
    if (!table) return;
    table.classList.remove("molan-table--editing", "molan-table--wide");
    table.style.removeProperty("--molan-table-width");
    for (let index = 1; index <= 12; index += 1) {
      table.style.removeProperty(`--molan-col-${index}`);
    }
  }

  function releaseTableEditLayout(root, refit = true) {
    if (!tableEditState.has(root)) return;
    resetTableEditLayout(root);
    if (refit) fitMolanTables(root);
  }

  function syncTableEditLayout(root) {
    const cell = tableCellFromNode(window.getSelection()?.anchorNode);
    if (!cell || !root.contains(cell) || !cell.closest(".vditor-ir")) {
      if (tableEditState.has(root)) releaseTableEditLayout(root);
      return;
    }
    const table = cell.closest("table");
    const tables = editTables(root);
    const state = tableEditState.get(root);
    if (state && tables.indexOf(table) === state.index && tables.length === state.tableCount) return;
    if (state) releaseTableEditLayout(root);
    captureTableEditLayout(root, table);
  }

  function bindTableEditStability(root) {
    if (!root?.querySelector?.(".vditor-ir") || watchedTableRoots.has(root)) return;
    watchedTableRoots.add(root);
    root.addEventListener("input", () => {
      if (tableEditState.has(root)) restoreTableEditLayout(root);
    });
    root.addEventListener("compositionstart", () => syncTableEditLayout(root));
    root.addEventListener("compositionend", () => {
      if (tableEditState.has(root)) restoreTableEditLayout(root);
    });
    root.addEventListener("beforeinput", () => syncTableEditLayout(root));
    document.addEventListener("selectionchange", () => syncTableEditLayout(root));
  }
