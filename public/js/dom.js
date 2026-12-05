/**
 * Creates an element. `class` and `attrs` are special; every other prop is set
 * as a property. Text always goes through textContent, never innerHTML.
 */
export function h(tag, { class: className, attrs = {}, ...props } = {}, children = []) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  Object.assign(node, props);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

/**
 * Makes `container` show one component per item, reusing existing components so
 * the DOM nodes a person is touching are never thrown away.
 *
 * @template T, C
 * @param {Element} container
 * @param {Map<string, C & {element: Element}>} components kept between calls
 * @param {T[]} items in display order
 * @param {object} how
 * @param {(item: T) => string} how.keyOf
 * @param {(item: T) => C & {element: Element}} how.create
 * @param {(component: C, item: T) => void} how.update
 */
export function reconcile(container, components, items, { keyOf, create, update }) {
  const seen = new Set();
  items.forEach((item, index) => {
    const key = keyOf(item);
    seen.add(key);
    let component = components.get(key);
    if (component) {
      update(component, item);
    } else {
      component = create(item);
      components.set(key, component);
    }
    if (container.children[index] !== component.element) {
      container.insertBefore(component.element, container.children[index] ?? null);
    }
  });
  for (const [key, component] of components) {
    if (!seen.has(key)) {
      component.element.remove();
      components.delete(key);
    }
  }
}

/** Sorts documents by name, as a person reads them. */
export const byName = (a, b) => a.name.localeCompare(b.name);
