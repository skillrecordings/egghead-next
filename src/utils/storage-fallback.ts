/**
 * Runs in <head>, before our bundles. A browser that blocks all cookies refuses
 * localStorage and sessionStorage too: only reading `window.localStorage`
 * throws. Libraries do that while they load, and then nothing on the page works.
 *
 * Such a page gets storage that lasts as long as the page. Nothing is kept, which
 * is what the visitor asked for. Storage that's only full stays: it can still be
 * read, so whoever writes to it has to expect an error.
 */
export const STORAGE_FALLBACK_SCRIPT = `(function () {
  var has = Object.prototype.hasOwnProperty;
  // The items are its own properties, as they are in the browser's.
  var methods = {
    get length() { return Object.keys(this).length; },
    key: function (index) {
      var name = Object.keys(this)[index];
      return name === undefined ? null : name;
    },
    getItem: function (name) { return has.call(this, name) ? String(this[name]) : null; },
    setItem: function (name, value) { if (!(name in methods)) this[name] = String(value); },
    removeItem: function (name) { delete this[name]; },
    clear: function () { Object.keys(this).forEach(this.removeItem, this); }
  };
  ['localStorage', 'sessionStorage'].forEach(function (name) {
    try {
      if (window[name]) return;
    } catch (error) {}
    try {
      Object.defineProperty(window, name, {value: Object.create(methods), configurable: true});
    } catch (error) {}
  });
})();`
