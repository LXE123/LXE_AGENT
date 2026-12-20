// Exercise the same path as changing Appearance in another app window.
module.exports = async function setAnimations(js, enabled) {
  await js(`(() => {
    const key = "lxe.window.main.motion.v1", newValue = "${enabled ? "on" : "off"}";
    localStorage.setItem(key, newValue);
    window.dispatchEvent(new StorageEvent("storage", { key, newValue, storageArea: localStorage }));
    if (document.documentElement.dataset.motion !== newValue) throw new Error("Motion setting did not apply");
  })()`);
};
