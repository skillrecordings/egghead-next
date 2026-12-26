/**
 * Runs in <head>, before our bundles. A browser that blocks all cookies refuses
 * localStorage and sessionStorage too: only reading `window.localStorage`
 * throws. Libraries do that while they load, and then nothing on the page works.
 *
 * Such a page gets storage that lasts as long as the page. Nothing is kept, which
 * is what the visitor asked for.
 */
export const STORAGE_FALLBACK_SCRIPT = `(function () {
  ['localStorage', 'sessionStorage'].forEach(function (name) {
    try {
      if (window[name]) return;
    } catch (error) {}
    var items = Object.create(null);
    var storage = {
      get length() { return Object.keys(items).length; },
      key: function (index) { return Object.keys(items)[index] || null; },
      getItem: function (key) { return key in items ? items[key] : null; },
      setItem: function (key, value) { items[key] = String(value); },
      removeItem: function (key) { delete items[key]; },
      clear: function () { items = Object.create(null); }
    };
    try {
      Object.defineProperty(window, name, {value: storage, configurable: true});
    } catch (error) {}
  });
})();`
