def test_lock_is_shared_with_amazon_and_separates_accounts(monkeypatch,tmp_path):
    import subprocess,sys
    from services.mabang.export_lock import warehouse_export_lock
    from amazon_replenishment import store_msku_actual_inventory as amazon
    assert amazon.warehouse_export_lock is warehouse_export_lock
    monkeypatch.setenv('LXE_DATA_ROOT',str(tmp_path))
    with warehouse_export_lock('account-a'):
        with warehouse_export_lock('account-b'):pass
        code="from services.mabang.export_lock import warehouse_export_lock\nwith warehouse_export_lock('account-a'):pass"
        p=subprocess.run([sys.executable,'-c',code],capture_output=True,text=True)
        assert p.returncode!=0 and 'InterProcessLockTimeout' in p.stderr
