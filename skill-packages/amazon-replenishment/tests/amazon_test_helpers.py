from pathlib import Path


def _annotate_active_test_source(path: Path, *, requested_store_name: str | None = None) -> None:
    """Existing report fixtures represent verified product catalog records."""
    from openpyxl import load_workbook
    from amazon_replenishment.source_verification import annotate_source
    from amazon_replenishment.sku_catalog import SkuCatalogSnapshot, LocalSkuDefinition
    from amazon_replenishment.combo_sku import ComboComponent
    from decimal import Decimal
    workbook = load_workbook(path, read_only=True)
    try:
        values = workbook.worksheets[0].values
        headers = next(values)
        rows = [dict(zip(headers, row)) for row in values]
    finally:
        workbook.close()
    name = path.name.split('-', 1)[1].split('_', 1)[0]
    skus = tuple(LocalSkuDefinition(sku, 2, (ComboComponent('STOCK-A', Decimal(1)), ComboComponent('STOCK-B', Decimal(2))))
                 if sku.startswith('COMBO') else LocalSkuDefinition(sku, 1)
                 for sku in dict.fromkeys(str(row.get('本地SKU') or '') for row in rows) if sku)
    annotate_source(path, SkuCatalogSnapshot(name, '10', 'shopId', skus), requested_store_name=requested_store_name or name)



def _stamp_active_test_report(path: Path) -> None:
    from amazon_replenishment.source_verification import stamp_report
    name = path.name.split('-', 1)[1].split('_', 1)[0]
    stamp_report(path, {'version': 3, 'verification_method': 'stock_then_combo', 'scope': 'xlsx_all', 'unverified_rows': [], 'store_name': name, 'requested_store_name': name, 'source_fingerprint': 'a'*64, 'snapshot_id': 'b'*64, 'shop_id': '10', 'site': 'us', 'collected_at': '2026-09-07T00:00:00+00:00', 'original_row_count': 10, 'binding_verified_row_count': 10, 'binding_unverified_row_count': 0})
