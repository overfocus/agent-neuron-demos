// A priority queue whose items gain priority as they wait.
//
//   score now = priority + growth x seconds waited
//
// Every item gains at the same rate, so two waiting items never swap places by
// waiting alone: the one ahead stays ahead. The order can therefore be kept by a
// number that does not change, priority - growth x arrival time, in an ordinary
// heap, and nothing has to be scored again as time passes. Adding, taking, and
// setting a priority each cost about log2(n) steps.
//
// growth 0 is strict priority. growth Infinity is order of arrival.

/** @param {number} growth points of priority gained per second of waiting */
export function createQueue(growth) {
  const heap = [];
  const place = new Map(); // id -> index in heap
  let count = 0;

  const keyOf = (priority, at) => (growth === Infinity ? 0 : priority - (growth * at) / 1000);
  // Equal keys go in order of arrival.
  const before = (a, b) => a.key > b.key || (a.key === b.key && a.order < b.order);
  const put = (item, i) => {
    heap[i] = item;
    place.set(item.id, i);
  };
  const up = (i) => {
    const item = heap[i];
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!before(item, heap[parent])) break;
      put(heap[parent], i);
      i = parent;
    }
    put(item, i);
    return i;
  };
  const down = (i) => {
    const item = heap[i];
    for (;;) {
      let child = 2 * i + 1;
      if (child >= heap.length) break;
      if (child + 1 < heap.length && before(heap[child + 1], heap[child])) child += 1;
      if (!before(heap[child], item)) break;
      put(heap[child], i);
      i = child;
    }
    put(item, i);
  };
  const removeAt = (i) => {
    const item = heap[i];
    place.delete(item.id);
    const last = heap.pop();
    if (i < heap.length) {
      put(last, i);
      down(up(i));
    }
    return item;
  };

  return {
    get size() {
      return heap.length;
    },
    add(id, priority, at) {
      if (place.has(id)) throw new Error(`${id} is already waiting`);
      heap.push({ id, priority, at, key: keyOf(priority, at), order: count++ });
      up(heap.length - 1);
    },
    /** Gives a waiting item a new priority. It keeps its age. False when it is not waiting. */
    set(id, priority) {
      const i = place.get(id);
      if (i === undefined) return false;
      heap[i].priority = priority;
      heap[i].key = keyOf(priority, heap[i].at);
      down(up(i));
      return true;
    },
    remove(id) {
      const i = place.get(id);
      return i === undefined ? null : removeAt(i);
    },
    /** The item with the highest score, or null. */
    take() {
      return heap.length ? removeAt(0) : null;
    },
  };
}
