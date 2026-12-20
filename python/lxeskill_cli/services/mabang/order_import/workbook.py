from __future__ import annotations

from copy import copy
from pathlib import Path
from typing import Any, BinaryIO

from openpyxl import load_workbook
from openpyxl.utils.cell import get_column_letter
from openpyxl.utils.cell import range_boundaries

from shared.filesystem import (
    atomic_open, display_path, display_path_errors, ensure_dir, filesystem_path, open_file,
)


TEMPLATE_SHEET = "订单标准模板"
ORDER_ID_COLUMNS = (1, 2)  # A, B
OUTPUT_SKU_COLUMN = 4  # D
OUTPUT_UNIT_PRICE_COLUMN = 19  # S
OUTPUT_QUANTITY_COLUMN = 20  # T
OUTPUT_COLUMNS = (*ORDER_ID_COLUMNS, OUTPUT_SKU_COLUMN, OUTPUT_UNIT_PRICE_COLUMN, OUTPUT_QUANTITY_COLUMN)
REQUIRED_TEMPLATE_HEADERS = {
    1: "*订单编号",
    2: "*交易编号",
    4: "*sku",
    20: "*商品数量",
}


class OrderImportWorkbookError(ValueError):
    """A source or Mabang order import workbook violates its contract."""


def set_literal(cell: Any, value: Any) -> None:
    cell.value = value
    if isinstance(value, str):
        cell.data_type = "s"


@display_path_errors()
def generate_order_workbook(
    rows: list[tuple[str, Any]],
    output_xlsx: str | Path,
    *,
    order_id: str,
    template_path: str | Path,
) -> dict[str, Any]:
    """Write selected SKU rows into a Mabang template and validate the result."""
    template = filesystem_path(template_path)
    if not template.is_file() or template.suffix.lower() != ".xlsx":
        raise OrderImportWorkbookError("马帮订单导入模板不存在或不是 XLSX 文件")

    output_path = display_path(output_xlsx)
    ensure_dir(output_path.parent)
    with atomic_open(output_path, "wb", file_mode=0o600) as stream:
        with open_file(template) as source:
            workbook = load_workbook(source, data_only=False)
        try:
            if TEMPLATE_SHEET not in workbook.sheetnames:
                raise OrderImportWorkbookError(f"本地订单模板缺少工作表: {TEMPLATE_SHEET}")
            sheet = workbook[TEMPLATE_SHEET]
            if sheet.max_row < 2:
                raise OrderImportWorkbookError("本地订单模板缺少数据行格式和默认值")
            headers = tuple(sheet.cell(1, column).value for column in range(1, sheet.max_column + 1))
            for column, expected in REQUIRED_TEMPLATE_HEADERS.items():
                actual = sheet.cell(1, column).value
                if actual != expected:
                    raise OrderImportWorkbookError(
                        f"本地订单模板第1行 {sheet.cell(1, column).coordinate} 表头不匹配: {actual!r}"
                    )
            blueprint_values = [sheet.cell(2, column).value for column in range(1, sheet.max_column + 1)]
            blueprint_styles = [copy(sheet.cell(2, column)._style) for column in range(1, sheet.max_column + 1)]
            blueprint_style_ids = [sheet.cell(2, column).style_id for column in range(1, sheet.max_column + 1)]
            blueprint_height = sheet.row_dimensions[2].height
            auto_filter = sheet.auto_filter.ref
            if auto_filter:
                first_column, first_row, last_column, _ = range_boundaries(auto_filter)
                sheet.auto_filter.ref = (
                    f"{get_column_letter(first_column)}{first_row}:"
                    f"{get_column_letter(last_column)}{len(rows) + first_row}"
                )
            sheet.delete_rows(2, sheet.max_row - 1)

            for row_index, (sku, quantity) in enumerate(rows, start=2):
                for column, (default_value, style) in enumerate(zip(blueprint_values, blueprint_styles), start=1):
                    cell = sheet.cell(row_index, column)
                    cell._style = copy(style)
                    if default_value is not None and column not in OUTPUT_COLUMNS:
                        set_literal(cell, default_value)
                if blueprint_height is not None:
                    sheet.row_dimensions[row_index].height = blueprint_height
                set_literal(sheet.cell(row_index, ORDER_ID_COLUMNS[0]), order_id)
                set_literal(sheet.cell(row_index, ORDER_ID_COLUMNS[1]), order_id)
                set_literal(sheet.cell(row_index, OUTPUT_SKU_COLUMN), sku)
                set_literal(sheet.cell(row_index, OUTPUT_UNIT_PRICE_COLUMN), 0)
                set_literal(sheet.cell(row_index, OUTPUT_QUANTITY_COLUMN), quantity)

            workbook.save(stream)
            expected_filter = sheet.auto_filter.ref
        finally:
            workbook.close()
        stream.flush()
        # Re-open the staged bytes and validate them before atomic publication.
        with open_file(stream.name) as saved:
            _validate_output(
                saved,
                expected_rows=rows,
                expected_order_id=order_id,
                expected_headers=headers,
                expected_defaults=blueprint_values,
                expected_style_ids=blueprint_style_ids,
                expected_height=blueprint_height,
                expected_auto_filter=expected_filter,
            )

    return {
        "output_xlsx": output_path,
        "order_id": order_id,
        "sku_count": len(rows),
        "quantity_value_count": sum(quantity is not None for _, quantity in rows),
    }


def _validate_output(
    stream: BinaryIO,
    *,
    expected_rows: list[tuple[str, Any]],
    expected_order_id: str,
    expected_headers: tuple[Any, ...],
    expected_defaults: list[Any],
    expected_style_ids: list[int],
    expected_height: float | None,
    expected_auto_filter: str | None,
) -> None:
    check = load_workbook(stream, read_only=False, data_only=False)
    try:
        if check.sheetnames != [TEMPLATE_SHEET]:
            raise OrderImportWorkbookError("生成文件工作表结构与本地模板不一致")
        sheet = check[TEMPLATE_SHEET]
        if sheet.max_row != len(expected_rows) + 1 or sheet.max_column != len(expected_headers):
            raise OrderImportWorkbookError("生成文件行数或列数与输入/模板结构不一致")
        if tuple(sheet.cell(1, column).value for column in range(1, sheet.max_column + 1)) != expected_headers:
            raise OrderImportWorkbookError("生成文件表头与本地模板不一致")
        if sheet.auto_filter.ref != expected_auto_filter:
            raise OrderImportWorkbookError("生成文件自动筛选范围与数据行数不一致")
        for index, (sku, quantity) in enumerate(expected_rows, start=2):
            for column, expected in enumerate(expected_defaults, start=1):
                if column in OUTPUT_COLUMNS:
                    continue
                if sheet.cell(index, column).value != expected:
                    raise OrderImportWorkbookError(f"生成文件第{index}行默认字段与模板不一致")
            expected_values = {
                ORDER_ID_COLUMNS[0]: expected_order_id,
                ORDER_ID_COLUMNS[1]: expected_order_id,
                OUTPUT_SKU_COLUMN: sku,
                OUTPUT_UNIT_PRICE_COLUMN: 0,
                OUTPUT_QUANTITY_COLUMN: quantity,
            }
            for column, expected in expected_values.items():
                if sheet.cell(index, column).value != expected:
                    raise OrderImportWorkbookError(f"生成文件第{index}行 {sheet.cell(1, column).value} 校验失败")
            if [sheet.cell(index, column).style_id for column in range(1, sheet.max_column + 1)] != expected_style_ids:
                raise OrderImportWorkbookError(f"生成文件第{index}行格式与模板不一致")
            if expected_height is not None and sheet.row_dimensions[index].height != expected_height:
                raise OrderImportWorkbookError(f"生成文件第{index}行高度与模板不一致")
    finally:
        check.close()
