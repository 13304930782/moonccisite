import {useEffect, useSyncExternalStore, type ComponentType} from 'react';
export type SlotName = 'global' | 'interior' | 'home' | 'logo' | 'lights' | 'hat' | 'footer' | 'greeting' | 'page';
const listeners = new Set<() => void>();
let Slot: ComponentType<{name: SlotName}> | null = null;
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export function FestivalSlot({name}: {name: SlotName}) {
  const Component = useSyncExternalStore(subscribe, () => Slot, () => null);
  const owner = name === 'global' || name === 'interior';
  useEffect(() => {
    if (!owner) return;
    let alive = true;
    import('./Runtime').then(module => { if (alive) { Slot = module.default; listeners.forEach(fn => fn()); } }).catch(() => {});
    return () => { alive = false; Slot = null; listeners.forEach(fn => fn()); };
  }, [owner]);
  return Component ? <Component name={name}/> : null;
}
