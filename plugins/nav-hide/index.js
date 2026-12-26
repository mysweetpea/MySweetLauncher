// Hides the navigation bar buttons picked in this plugin's options. Home,
// Library and Settings are never hidden. Undone when the plugin is turned off.
const ROUTES = [
  "discover",
  "guides",
  "downloads",
  "emulation",
  "achievements",
  "wishlist",
  "themes",
  "social",
];

module.exports = {
  start(ascendara) {
    let removeStyle = null;

    const apply = settings => {
      if (removeStyle) removeStyle();
      removeStyle = null;
      const selectors = ROUTES.filter(key => settings[key]).map(
        key => `.nav-item[data-nav-path="/${key}"]`
      );
      if (selectors.length === 0) return;
      removeStyle = ascendara.addStyle(
        `${selectors.join(", ")} { display: none !important; }`
      );
    };

    apply(ascendara.settings.all());
    ascendara.settings.onChange(apply);
  },
};
