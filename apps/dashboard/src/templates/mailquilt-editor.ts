/** Returns whether the `<mailquilt-editor>` custom element is already registered. */
export const isEditorElementDefined = () =>
  typeof customElements !== "undefined" &&
  customElements.get("mailquilt-editor") !== undefined;

/** Lazily loads the `@mailquilt/editor` package to register `<mailquilt-editor>`. */
export const loadMailquiltEditor = () => import("@mailquilt/editor");
