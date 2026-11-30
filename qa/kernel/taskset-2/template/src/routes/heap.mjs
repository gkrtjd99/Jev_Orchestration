// A binary heap: the smallest item is always on top. Used by the search in travel.mjs.

export class MinHeap {
  #items = [];
  #before;

  /** before(a, b) says whether a has to leave the heap before b. */
  constructor(before) {
    this.#before = before;
  }

  get size() {
    return this.#items.length;
  }

  /** The item that pop() would return, without removing it. */
  peek() {
    return this.#items[0];
  }

  push(item) {
    this.#items.push(item);
    this.#rise(this.#items.length - 1);
  }

  /** Removes and returns the smallest item; undefined when the heap is empty. */
  pop() {
    const items = this.#items;
    if (items.length === 0) return undefined;
    const top = items[0];
    const last = items.pop();
    if (items.length > 0) {
      items[0] = last;
      this.#sink(0);
    }
    return top;
  }

  #swap(a, b) {
    const items = this.#items;
    [items[a], items[b]] = [items[b], items[a]];
  }

  // Moves the item at `index` up until its parent is not after it.
  #rise(index) {
    const items = this.#items;
    let at = index;
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (!this.#before(items[at], items[parent])) break;
      this.#swap(at, parent);
      at = parent;
    }
  }

  // Moves the item at `index` down until neither child has to leave before it.
  #sink(index) {
    const items = this.#items;
    let at = index;
    for (;;) {
      const left = 2 * at + 1;
      const right = left + 1;
      let first = at;
      if (left < items.length && this.#before(items[left], items[first])) first = left;
      if (right < items.length && this.#before(items[right], items[at])) first = right;
      if (first === at) return;
      this.#swap(at, first);
      at = first;
    }
  }
}
