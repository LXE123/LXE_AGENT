from __future__ import annotations

import asyncio

import pytest

from mabang_test_helpers import _xlsx_bytes
from services.mabang.amazon.fba import combo_sku, sku_catalog, store_msku as msku
from services.mabang.amazon.fba.source_verification import load_verified_source
from services.mabang.amazon.fba.store_resolver import FbaStore

STORE = "Amazon-Lerxiuer-DE"
STORE_ID = "697456820"


@pytest.fixture
def catalog_calls(monkeypatch):
    calls = []

    async def unexpected(endpoint, body, **kwargs):
        calls.append(endpoint)
        pytest.fail(f"Unexpected product lookup: {endpoint}")

    monkeypatch.setattr(sku_catalog, "post_json", unexpected)
    monkeypatch.setattr(combo_sku, "post_json", unexpected)
    return calls


def mock_download(monkeypatch, tmp_path, *, local_sku="", store_label=STORE, rows=None):
    async def stores():
        return [FbaStore(STORE, STORE_ID, "shopId")]

    async def pipeline(spec):
        staging = spec.download_file.keywords["output_dir"]
        path = staging / f"202609101600-{STORE}_店铺MSKU数据.xlsx"
        default_row = {"店铺名称": store_label, "站点": "欧洲站", "MSKU": "0S-M98M-ZG2H",
                       "ASIN": "B0GHMN19YQ", "本地SKU": local_sku}
        path.write_bytes(_xlsx_bytes(
            [default_row] if rows is None else rows,
            columns=["店铺名称", "站点", "MSKU", "ASIN", "本地SKU", "pStatus"],
        ))
        return msku.StoreMskuExcelResult(STORE, STORE_ID, "shopId", 1, str(path), False, False)

    monkeypatch.setattr(msku, "fetch_fba_stores", stores)
    monkeypatch.setattr(msku, "run_export_pipeline", pipeline)
    return tmp_path / f"202609101600-{STORE}_店铺MSKU数据.xlsx"


@pytest.mark.parametrize('store_label', [STORE, f'{STORE},Amazon-Lerxiuer-FR,Amazon-Lerxiuer-IT', None])
def test_download_preserves_web_identity_and_missing_local_sku_without_official_queries(monkeypatch, tmp_path, store_label, catalog_calls):
    target = mock_download(monkeypatch, tmp_path, store_label=store_label)
    result = asyncio.run(msku.download_store_msku_excel(STORE_ID, "shopId", store_name=STORE, output_dir=tmp_path))
    assert result.xlsx_path == str(target)
    verified = load_verified_source(target, store_name=STORE)
    assert verified.metadata["store_id"] == STORE_ID and verified.metadata["id_type"] == "shopId"
    assert "site" not in verified.metadata and "shop_id" not in verified.metadata
    assert catalog_calls == []
    assert verified.records[0]["站点"] == "欧洲站"
    assert verified.records[0]["店铺名称"] == store_label
    assert verified.metadata["binding_verified_row_count"] == 0
    assert list(tmp_path.iterdir()) == [target]


@pytest.mark.parametrize("store_id,id_type,name", [
    ("other", "shopId", STORE), (STORE_ID, "fbaWarehouseIds[]", STORE), (STORE_ID, "shopId", "other"),
])
def test_inconsistent_web_identity_stops_before_download(monkeypatch, tmp_path, catalog_calls, store_id, id_type, name):
    mock_download(monkeypatch, tmp_path)

    async def forbidden(*args, **kwargs):
        pytest.fail("Mismatched store reached export")

    monkeypatch.setattr(msku, "run_export_pipeline", forbidden)
    with pytest.raises(msku.StoreMskuDownloadError, match="未唯一对应"):
        asyncio.run(msku.download_store_msku_excel(store_id, id_type, store_name=name, output_dir=tmp_path))
    assert not catalog_calls and not list(tmp_path.iterdir())


def test_download_verifies_all_statuses_and_reuses_combo_definition(monkeypatch, tmp_path, catalog_calls):
    statuses = ["Active", "在售", "Inactive", "停售", "delete", "Incomplete", None]
    rows = [{"MSKU": f"Amazon.Found.{index}", "本地SKU": "C", "pStatus": status}
            for index, status in enumerate(statuses)]
    target = mock_download(monkeypatch, tmp_path, rows=rows)

    async def post(endpoint, body, **kwargs):
        catalog_calls.append(endpoint)
        if endpoint == "stock-skus/search":
            assert body["stockSkuList"] == "C"
            return {"code": 200, "data": {"data": None, "nextCursor": ""}}
        assert endpoint == "combo-skus/search" and body["comboSkuList"] == ["C"]
        record = {"comboSku": "C", "comboProductDetail": [{"stockSku": "S", "quantity": 2}]}
        return {"code": 200, "data": {"data": [record], "total": 1, "page": 1, "rowsPerPage": 20}}

    monkeypatch.setattr(sku_catalog, "post_json", post)
    monkeypatch.setattr(combo_sku, "post_json", post)
    asyncio.run(msku.download_store_msku_excel(STORE_ID, "shopId", store_name=STORE, output_dir=tmp_path))
    verified = load_verified_source(target, store_name=STORE)
    assert catalog_calls == ["stock-skus/search", "combo-skus/search"]
    assert [record["pStatus"] for record in verified.records] == statuses
    assert verified.metadata["binding_verified_row_count"] == len(rows)
    assert verified.combo_map["C"].components == (combo_sku.ComboComponent("S", 2),)


@pytest.mark.parametrize("existing", [False, True])
def test_catalog_later_page_failure_has_no_publication_or_auth_retry(monkeypatch, tmp_path, existing, catalog_calls):
    from services.commands.mabang import download_store_msku_excel as cli

    target = mock_download(monkeypatch, tmp_path, local_sku="S")

    async def stock(endpoint, body, **kwargs):
        catalog_calls.append(endpoint)
        assert endpoint == "stock-skus/search"
        if "cursor" not in body:
            return {"code": 200, "data": {"data": [{"stockSku": "S"}], "nextCursor": "next"}}
        return {"code": 200, "data": {"data": None, "nextCursor": "next"}}

    monkeypatch.setattr(sku_catalog, "post_json", stock)
    original = _xlsx_bytes([{"previous": "valid report"}], columns=["previous"])
    if existing:
        target.write_bytes(original)

    async def download(store_id, id_type, *, store_name):
        return await msku.download_store_msku_excel(store_id, id_type, store_name=store_name, output_dir=tmp_path)

    monkeypatch.setattr(cli, "download_store_msku_excel", download)
    result = cli.run({"store_id": STORE_ID, "id_type": "shopId", "store_name": STORE})
    assert not result["success"] and result["auth_refresh_required"] is False
    assert "page=2" in result["exception"] and "结构或分页数量异常" in result["exception"]
    assert catalog_calls == ['stock-skus/search', 'stock-skus/search']
    assert list(tmp_path.iterdir()) == ([target] if existing else [])
    if existing:
        assert target.read_bytes() == original
