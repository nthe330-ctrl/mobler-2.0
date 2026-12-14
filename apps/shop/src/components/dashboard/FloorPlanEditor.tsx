import { useCallback, useEffect, useMemo, useState } from 'react';
import { Camera, Copy, Plus, Redo2, RotateCw, Trash2, Undo2 } from 'lucide-react';
import { uploadShopImage } from '../../hooks/useShopCollection';
import FloorPlanView, { PlanItemRef } from '@shared/components/FloorPlanView';
import {
  checkFloorPlan, DiningTable, emptyFloorPlan, Fixture, FIXTURE_KINDS, FixtureKind, Floor, FloorPlan,
  POWER_OUTLETS, Rotation, TABLE_SHAPES, TableShape, ZONE_TAGS
} from '@shared/floorPlan';
import { ApiError } from '@shared/api/http';
import { http } from '../../services/shopApi';
import { useShopAuth } from '../../context/ShopAuthContext';
import { useShopI18n } from '../../i18n/useShopI18n';
import { useApiError } from '../../i18n/apiError';

interface ShopFloorPlan { version: number; published: FloorPlan; draft?: FloorPlan; needs_review?: boolean; published_at?: string }

const MAX_UNDO = 50;
const SIZE: Record<TableShape, [number, number]> = { round: [4, 4], square: [4, 4], rect: [6, 4], sofa: [8, 3], bar_seat: [2, 2] };
const FIXTURE_SIZE: Record<FixtureKind, [number, number]> = { wall: [10, 1], door: [3, 1], window: [4, 1], toilet: [4, 4], stairs: [4, 6], bar_counter: [10, 2] };
const newId = () => crypto.randomUUID();
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 min-h-[44px] text-sm font-bold disabled:opacity-40';
const input = 'rounded-lg border border-gray-200 px-3 py-2 text-sm min-h-[44px] w-full';

/** First spot on the floor where a w×h box overlaps nothing (falls back to the top-left). */
function freeSpot(plan: FloorPlan, floor: Floor, w: number, h: number) {
  const boxes = [
    ...plan.layouts.filter(l => plan.tables.some(t => t.id === l.table_id && t.floor_id === floor.id)),
    ...plan.fixtures.filter(x => x.floor_id === floor.id)
  ].map(b => (b.rotation === 90 || b.rotation === 270 ? { ...b, w: b.h, h: b.w } : b));
  for (let y = 1; y + h <= floor.grid_rows; y++) {
    for (let x = 1; x + w <= floor.grid_cols; x++) {
      if (!boxes.some(b => x < b.x + b.w + 1 && b.x < x + w + 1 && y < b.y + b.h + 1 && b.y < y + h + 1)) return { x, y };
    }
  }
  return { x: 0, y: 0 };
}

/** Shop screen: draw floors, tables and fixtures; save a draft; publish it for bookings. */
export default function FloorPlanEditor() {
  const { activeShop, refresh } = useShopAuth();
  const shopId = activeShop?.id;
  const { t, tf } = useShopI18n();
  const apiError = useApiError();
  const [fp, setFp] = useState<ShopFloorPlan | null>(null);
  const [plan, setPlan] = useState<FloorPlan>(emptyFloorPlan());
  const [undo, setUndo] = useState<FloorPlan[]>([]);
  const [redo, setRedo] = useState<FloorPlan[]>([]);
  const [floorId, setFloorId] = useState<string>('');
  const [selected, setSelected] = useState<PlanItemRef | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string; lines?: string[] } | null>(null);

  const load = useCallback(async () => {
    if (!shopId) return;
    const r = await http.get<{ floorplan: ShopFloorPlan }>(`/merchant/shops/${shopId}/floorplan`);
    const working = r.floorplan.draft || r.floorplan.published;
    setFp(r.floorplan);
    setPlan(working);
    setUndo([]); setRedo([]); setSelected(null);
    setFloorId(id => working.floors.some(f => f.id === id) ? id : [...working.floors].sort((a, b) => a.sort - b.sort)[0]?.id || '');
  }, [shopId]);
  useEffect(() => { load().catch(e => setMessage({ kind: 'error', text: apiError(e) })); }, [load, apiError]);

  const base = fp ? fp.draft || fp.published : null;
  const dirty = !!base && JSON.stringify(base) !== JSON.stringify(plan);
  const publishedIds = useMemo(() => new Set(fp?.published.tables.map(x => x.id) || []), [fp]);
  const publishedFloorIds = useMemo(() => new Set(fp?.published.floors.map(x => x.id) || []), [fp]);
  const problems = useMemo(() => checkFloorPlan(plan), [plan]);

  /** Every edit goes through here so it can be undone. */
  const commit = (next: FloorPlan) => {
    setUndo(u => [...u.slice(-MAX_UNDO + 1), plan]);
    setRedo([]);
    setPlan(next);
  };
  const doUndo = () => { if (!undo.length) return; setRedo(r => [plan, ...r]); setPlan(undo[undo.length - 1]); setUndo(u => u.slice(0, -1)); };
  const doRedo = () => { if (!redo.length) return; setUndo(u => [...u, plan]); setPlan(redo[0]); setRedo(r => r.slice(1)); };

  const floors = [...plan.floors].sort((a, b) => a.sort - b.sort);
  const floor = plan.floors.find(f => f.id === floorId);
  const selTable = selected?.kind === 'table' ? plan.tables.find(x => x.id === selected.id) : undefined;
  const selLayout = selTable && plan.layouts.find(l => l.table_id === selTable.id);
  const selFixture = selected?.kind === 'fixture' ? plan.fixtures.find(x => x.id === selected.id) : undefined;

  const addFloor = () => {
    const f: Floor = { id: newId(), name: tf('shop.fp.floorN', { n: plan.floors.length + 1 }), sort: plan.floors.length, grid_cols: 40, grid_rows: 30 };
    commit({ ...plan, floors: [...plan.floors, f] });
    setFloorId(f.id);
  };
  const updateFloor = (patch: Partial<Floor>) => commit({ ...plan, floors: plan.floors.map(f => (f.id === floorId ? { ...f, ...patch } : f)) });
  const removeFloor = () => {
    if (!floor) return;
    if (publishedFloorIds.has(floor.id)) { updateFloor({ archived_at: floor.archived_at ? undefined : new Date().toISOString() }); return; }
    const gone = new Set(plan.tables.filter(x => x.floor_id === floor.id).map(x => x.id));
    if (plan.tables.some(x => gone.has(x.id) && publishedIds.has(x.id))) return;
    commit({
      floors: plan.floors.filter(f => f.id !== floor.id),
      tables: plan.tables.filter(x => !gone.has(x.id)),
      layouts: plan.layouts.filter(l => !gone.has(l.table_id)),
      fixtures: plan.fixtures.filter(x => x.floor_id !== floor.id)
    });
    setFloorId(floors.find(f => f.id !== floor.id)?.id || '');
  };

  const nextCode = () => {
    const used = new Set(plan.tables.map(x => x.code.toLowerCase()));
    let n = plan.tables.length + 1;
    while (used.has(`t${n}`)) n++;
    return `T${n}`;
  };
  const addTable = (shape: TableShape) => {
    if (!floor) return;
    const [w, h] = SIZE[shape];
    const id = newId();
    const seats = shape === 'bar_seat' ? 1 : shape === 'sofa' ? 6 : shape === 'rect' ? 4 : 2;
    const table: DiningTable = { id, floor_id: floor.id, code: nextCode(), seats_min: 1, seats_max: seats, zone_tags: [], bookable_online: true, status: 'active' };
    commit({ ...plan, tables: [...plan.tables, table], layouts: [...plan.layouts, { table_id: id, ...freeSpot(plan, floor, w, h), w, h, rotation: 0, shape }] });
    setSelected({ kind: 'table', id });
  };
  const addFixture = (kind: FixtureKind) => {
    if (!floor) return;
    const [w, h] = FIXTURE_SIZE[kind];
    const fx: Fixture = { id: newId(), floor_id: floor.id, kind, ...freeSpot(plan, floor, w, h), w, h, rotation: 0 };
    commit({ ...plan, fixtures: [...plan.fixtures, fx] });
    setSelected({ kind: 'fixture', id: fx.id });
  };

  const patchTable = (patch: Partial<DiningTable>) =>
    selTable && commit({ ...plan, tables: plan.tables.map(x => (x.id === selTable.id ? { ...x, ...patch } : x)) });
  const patchLayout = (patch: Partial<typeof selLayout>) =>
    selLayout && commit({ ...plan, layouts: plan.layouts.map(l => (l.table_id === selLayout.table_id ? { ...l, ...patch } as any : l)) });
  const patchFixture = (patch: Partial<Fixture>) =>
    selFixture && commit({ ...plan, fixtures: plan.fixtures.map(x => (x.id === selFixture.id ? { ...x, ...patch } : x)) });

  /** Size as drawn (a quarter turn swaps the stored w and h), typed in from the panel. */
  const selBox = selLayout || selFixture;
  const turned = !!selBox && (selBox.rotation === 90 || selBox.rotation === 270);
  const setSize = (side: 'w' | 'h', value: number) => {
    if (!selBox || !floor) return;
    const key = turned ? (side === 'w' ? 'h' : 'w') : side;
    const room = side === 'w' ? floor.grid_cols - selBox.x : floor.grid_rows - selBox.y;
    const patch = { [key]: Math.min(Math.max(1, Math.trunc(value) || 1), Math.max(1, room)) };
    if (selLayout) patchLayout(patch); else patchFixture(patch);
  };

  /** Same limit and upload as menu photos; the URL goes into the draft like any other edit. */
  const uploadTablePhoto = async (file: File | undefined) => {
    if (!file || !shopId || !selTable) return;
    const tableId = selTable.id;
    if (file.size > 3 * 1024 * 1024) { setMessage({ kind: 'error', text: t('shop.menu.imgTooBig') }); return; }
    setUploading(true);
    try {
      const url = await uploadShopImage(shopId, file);
      setPlan(p => ({ ...p, tables: p.tables.map(x => (x.id === tableId ? { ...x, photo_url: url } : x)) }));
      setUndo(u => [...u.slice(-MAX_UNDO + 1), plan]); setRedo([]);
    } catch (err) {
      setMessage({ kind: 'error', text: apiError(err) || t('shop.menu.uploadFailed') });
    } finally {
      setUploading(false);
    }
  };

  const rotate = () => {
    const turn = (r: Rotation) => ((r + 90) % 360) as Rotation;
    if (selLayout) patchLayout({ rotation: turn(selLayout.rotation) });
    if (selFixture) patchFixture({ rotation: turn(selFixture.rotation) });
  };
  const duplicate = () => {
    if (!floor) return;
    if (selTable && selLayout) {
      const id = newId();
      commit({
        ...plan,
        tables: [...plan.tables, { ...selTable, id, code: nextCode(), status: 'active' }],
        layouts: [...plan.layouts, { ...selLayout, table_id: id, ...freeSpot(plan, floor, selLayout.w, selLayout.h) }]
      });
      setSelected({ kind: 'table', id });
    } else if (selFixture) {
      const id = newId();
      commit({ ...plan, fixtures: [...plan.fixtures, { ...selFixture, id, ...freeSpot(plan, floor, selFixture.w, selFixture.h) }] });
      setSelected({ kind: 'fixture', id });
    }
  };
  /** A published table is archived, never deleted: bookings point at it. */
  const remove = () => {
    if (selTable) {
      if (publishedIds.has(selTable.id)) patchTable({ status: selTable.status === 'archived' ? 'active' : 'archived' });
      else {
        commit({ ...plan, tables: plan.tables.filter(x => x.id !== selTable.id), layouts: plan.layouts.filter(l => l.table_id !== selTable.id) });
        setSelected(null);
      }
    } else if (selFixture) {
      commit({ ...plan, fixtures: plan.fixtures.filter(x => x.id !== selFixture.id) });
      setSelected(null);
    }
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, select, textarea')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); doRedo(); }
      else if (e.key === 'Delete' || e.key === 'Backspace') remove();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const problemText = (p: { code: string; id?: string; other?: string }) => {
    const name = (id?: string) => plan.tables.find(x => x.id === id)?.code || plan.floors.find(x => x.id === id)?.name || t(`shop.fp.fixture.${plan.fixtures.find(x => x.id === id)?.kind}`, '');
    return tf(`shop.fp.problem.${p.code}`, { item: name(p.id), other: name(p.other) });
  };
  const bookingLines = (e: unknown) =>
    ((e as ApiError)?.data?.detail?.bookings || []).map((b: any) =>
      tf('shop.fp.bookingLine', { date: b.date, time: b.time, guests: b.guests, table: plan.tables.find(x => x.id === b.table_id)?.code || b.table_id }));

  const run = async (fn: () => Promise<void>) => {
    if (busy || !shopId) return;
    setBusy(true);
    setMessage(null);
    try { await fn(); } catch (e) { setMessage({ kind: 'error', text: apiError(e), lines: bookingLines(e) }); } finally { setBusy(false); }
  };
  const saveDraft = async () => {
    const r = await http.put<{ floorplan: ShopFloorPlan }>(`/merchant/shops/${shopId}/floorplan/draft`, { version: fp!.version, plan });
    setFp(r.floorplan);
    return r.floorplan;
  };
  const publish = () => run(async () => {
    const saved = dirty || !fp!.draft ? await saveDraft() : fp!;
    const post = (confirm_warnings?: boolean) =>
      http.post<{ floorplan: ShopFloorPlan }>(`/merchant/shops/${shopId}/floorplan/publish`, { version: saved.version, confirm_warnings });
    try {
      await post();
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'FLOORPLAN_CONFIRM_REQUIRED') throw e;
      if (!window.confirm(`${apiError(e)}\n\n${bookingLines(e).join('\n')}`)) return;
      await post(true);
    }
    await load();
    await refresh();
    setMessage({ kind: 'ok', text: t('shop.fp.published') });
  });
  const discard = () => run(async () => {
    if (!window.confirm(t('shop.fp.discardConfirm'))) return;
    await http.request(`/merchant/shops/${shopId}/floorplan/draft`, { method: 'DELETE' });
    await load();
  });
  const openBookings = () => run(async () => {
    await http.put(`/merchant/shops/${shopId}`, { bookingSettings: { acceptingBookings: true } });
    await refresh();
    setMessage({ kind: 'ok', text: t('shop.fp.bookingsOpened') });
  });

  if (!shopId) return null;
  if (!fp) return <div className="p-10 text-center text-gray-500 text-sm">{message?.text || t('shop.common.loading')}</div>;
  const accepting = activeShop?.bookingSettings?.acceptingBookings !== false;
  const hasPublishedTable = fp.published.tables.some(x => x.status === 'active' && x.bookable_online);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-2xl font-black text-gray-900 mr-auto">{t('shop.nav.floorplan')}</h2>
        <button onClick={doUndo} disabled={!undo.length} className={`${btn} bg-gray-100`} aria-label={t('shop.fp.undo')} title={t('shop.fp.undo')}><Undo2 size={16} /></button>
        <button onClick={doRedo} disabled={!redo.length} className={`${btn} bg-gray-100`} aria-label={t('shop.fp.redo')} title={t('shop.fp.redo')}><Redo2 size={16} /></button>
        {fp.draft && <button onClick={discard} disabled={busy} className={`${btn} bg-gray-100`}>{t('shop.fp.discard')}</button>}
        <button onClick={() => run(async () => { await saveDraft(); setMessage({ kind: 'ok', text: t('shop.fp.saved') }); })} disabled={busy || !dirty} className={`${btn} bg-gray-900 text-white`}>{t('shop.fp.saveDraft')}</button>
        <button onClick={publish} disabled={busy || (!dirty && !fp.draft) || problems.errors.length > 0} className={`${btn} bg-red-600 text-white`}>{t('shop.fp.publish')}</button>
      </div>

      {fp.needs_review && <p className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-900">{t('shop.fp.needsReview')}</p>}
      {(dirty || fp.draft) && <p className="text-xs text-gray-500">{t('shop.fp.draftHint')}</p>}
      {message && (
        <div role={message.kind === 'error' ? 'alert' : 'status'} className={`rounded-xl px-4 py-3 text-sm ${message.kind === 'error' ? 'bg-rose-50 text-rose-800 border border-rose-200' : 'bg-emerald-50 text-emerald-800 border border-emerald-200'}`}>
          <p>{message.text}</p>
          {message.lines?.map(l => <p key={l} className="text-xs mt-1">• {l}</p>)}
        </div>
      )}
      {hasPublishedTable && !accepting && (
        <div className="rounded-xl bg-blue-50 border border-blue-200 px-4 py-3 text-sm text-blue-900 flex flex-wrap items-center gap-3">
          <span className="flex-1">{t('shop.fp.openBookingsHint')}</span>
          <button onClick={openBookings} disabled={busy} className={`${btn} bg-blue-600 text-white`}>{t('shop.fp.openBookings')}</button>
        </div>
      )}

      {!plan.floors.length ? (
        <div className="rounded-2xl border border-dashed border-gray-300 bg-white p-10 text-center flex flex-col items-center gap-3">
          <p className="font-bold text-gray-900">{t('shop.fp.emptyTitle')}</p>
          <p className="text-sm text-gray-500 max-w-md">{t('shop.fp.emptyHint')}</p>
          <button onClick={addFloor} className={`${btn} bg-red-600 text-white`}><Plus size={16} /> {t('shop.fp.addFirstFloor')}</button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2" role="tablist">
            {floors.map(f => (
              <button key={f.id} role="tab" aria-selected={f.id === floorId} onClick={() => { setFloorId(f.id); setSelected(null); }}
                className={`${btn} ${f.id === floorId ? 'bg-red-600 text-white' : 'bg-white border border-gray-200 text-gray-700'} ${f.archived_at ? 'line-through opacity-60' : ''}`}>
                {f.name}
              </button>
            ))}
            <button onClick={addFloor} className={`${btn} bg-white border border-dashed border-gray-300 text-gray-600`}><Plus size={16} /> {t('shop.fp.addFloor')}</button>
          </div>

          <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
            <div className="flex flex-col gap-3 min-w-0">
              <div className="flex flex-wrap gap-2">
                {TABLE_SHAPES.map(s => (
                  <button key={s} onClick={() => addTable(s)} disabled={!floor} className={`${btn} bg-orange-50 border border-orange-200 text-orange-900`}>
                    <Plus size={14} /> {t(`shop.fp.shape.${s}`)}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                {FIXTURE_KINDS.map(k => (
                  <button key={k} onClick={() => addFixture(k)} disabled={!floor} className={`${btn} bg-stone-100 border border-stone-200 text-stone-800`}>
                    <Plus size={14} /> {t(`shop.fp.fixture.${k}`)}
                  </button>
                ))}
              </div>
              {floor && (
                <div className="rounded-2xl border border-gray-200 bg-white p-2 overflow-auto">
                  <FloorPlanView
                    plan={plan}
                    floorId={floor.id}
                    selected={selected}
                    onSelect={setSelected}
                    onChangeStart={() => { setUndo(u => [...u.slice(-MAX_UNDO + 1), plan]); setRedo([]); }}
                    onChange={(item, box) => setPlan(p => item.kind === 'table'
                      ? { ...p, layouts: p.layouts.map(l => (l.table_id === item.id ? { ...l, ...box } : l)) }
                      : { ...p, fixtures: p.fixtures.map(x => (x.id === item.id ? { ...x, ...box } : x)) })}
                    fixtureLabel={k => t(`shop.fp.fixture.${k}`)}
                    className="w-full h-auto min-w-[560px]"
                  />
                </div>
              )}
              <p className="text-xs text-gray-500">{t('shop.fp.canvasHint')}</p>
            </div>

            <aside className="flex flex-col gap-3">
              {selTable && selLayout ? (
                <section className="rounded-2xl border border-gray-200 bg-white p-4 flex flex-col gap-3">
                  <h3 className="font-bold">{t('shop.fp.tableProps')}</h3>
                  <label className="text-xs font-bold text-gray-600">{t('shop.fp.code')}
                    <input value={selTable.code} maxLength={40} onChange={e => patchTable({ code: e.target.value })} className={input} />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-xs font-bold text-gray-600">{t('shop.fp.seatsMin')}
                      <input type="number" min={1} max={999} value={selTable.seats_min} onChange={e => patchTable({ seats_min: Math.trunc(Number(e.target.value)) || 0 })} className={input} />
                    </label>
                    <label className="text-xs font-bold text-gray-600">{t('shop.fp.seatsMax')}
                      <input type="number" min={1} max={999} value={selTable.seats_max} onChange={e => patchTable({ seats_max: Math.trunc(Number(e.target.value)) || 0 })} className={input} />
                    </label>
                  </div>
                  <label className="text-xs font-bold text-gray-600">{t('shop.fp.shape')}
                    <select value={selLayout.shape} onChange={e => patchLayout({ shape: e.target.value as TableShape })} className={input}>
                      {TABLE_SHAPES.map(s => <option key={s} value={s}>{t(`shop.fp.shape.${s}`)}</option>)}
                    </select>
                  </label>
                  <fieldset className="flex flex-wrap gap-1.5">
                    <legend className="text-xs font-bold text-gray-600 mb-1">{t('shop.fp.zones')}</legend>
                    {ZONE_TAGS.map(z => {
                      const on = selTable.zone_tags.includes(z);
                      return (
                        <button key={z} type="button" aria-pressed={on}
                          onClick={() => patchTable({ zone_tags: on ? selTable.zone_tags.filter(x => x !== z) : [...selTable.zone_tags, z] })}
                          className={`rounded-full px-3 min-h-[36px] text-xs font-bold border ${on ? 'bg-red-600 text-white border-red-600' : 'bg-white border-gray-200 text-gray-700'}`}>
                          {t(`shop.fp.zone.${z}`)}
                        </button>
                      );
                    })}
                  </fieldset>
                  <fieldset className="flex flex-wrap gap-1.5">
                    <legend className="text-xs font-bold text-gray-600 mb-1">{t('shop.fp.power')}</legend>
                    {POWER_OUTLETS.map(p => {
                      const have = selTable.power || [];
                      const on = have.includes(p);
                      return (
                        <button key={p} type="button" aria-pressed={on}
                          onClick={() => patchTable({ power: on ? have.filter(x => x !== p) : [...have, p] })}
                          className={`rounded-full px-3 min-h-[36px] text-xs font-bold border ${on ? 'bg-amber-500 text-white border-amber-500' : 'bg-white border-gray-200 text-gray-700'}`}>
                          ⚡ {t(`shop.fp.power.${p}`)}
                        </button>
                      );
                    })}
                  </fieldset>
                  <label className="flex items-center gap-2 text-sm min-h-[44px]">
                    <input type="checkbox" className="w-5 h-5" checked={selTable.bookable_online} onChange={e => patchTable({ bookable_online: e.target.checked })} />
                    {t('shop.fp.bookableOnline')}
                  </label>
                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-bold text-gray-600">{t('shop.fp.photo')}</span>
                    {selTable.photo_url && (
                      <img src={selTable.photo_url} alt={t('shop.fp.photo')} className="w-full max-h-40 object-cover rounded-xl border border-gray-200" />
                    )}
                    <div className="flex gap-2">
                      <label className={`${btn} flex-1 bg-gray-100 cursor-pointer ${uploading ? 'opacity-60 pointer-events-none' : ''}`}>
                        <Camera size={16} /> {uploading ? t('shop.fp.photoUploading') : t(selTable.photo_url ? 'shop.fp.photoChange' : 'shop.fp.photoUpload')}
                        <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={uploading}
                          onChange={e => { uploadTablePhoto(e.target.files?.[0]); e.target.value = ''; }} />
                      </label>
                      {selTable.photo_url && (
                        <button type="button" onClick={() => patchTable({ photo_url: undefined })} className={`${btn} bg-rose-50 text-rose-700`}
                          title={t('shop.fp.photoRemove')} aria-label={t('shop.fp.photoRemove')}><Trash2 size={16} /></button>
                      )}
                    </div>
                    <p className="text-[11px] text-gray-500">{t('shop.fp.photoHint')}</p>
                  </div>
                  {selTable.status === 'archived' && <p className="text-xs text-amber-700">{t('shop.fp.archivedHint')}</p>}
                </section>
              ) : selFixture ? (
                <section className="rounded-2xl border border-gray-200 bg-white p-4 flex flex-col gap-3">
                  <h3 className="font-bold">{t(`shop.fp.fixture.${selFixture.kind}`)}</h3>
                  <label className="text-xs font-bold text-gray-600">{t('shop.fp.label')}
                    <input value={selFixture.label || ''} maxLength={40} onChange={e => patchFixture({ label: e.target.value || undefined })} className={input} />
                  </label>
                </section>
              ) : floor ? (
                <section className="rounded-2xl border border-gray-200 bg-white p-4 flex flex-col gap-3">
                  <h3 className="font-bold">{t('shop.fp.floorProps')}</h3>
                  <label className="text-xs font-bold text-gray-600">{t('shop.fp.floorName')}
                    <input value={floor.name} maxLength={40} onChange={e => updateFloor({ name: e.target.value })} className={input} />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-xs font-bold text-gray-600">{t('shop.fp.gridCols')}
                      <input type="number" min={10} max={200} value={floor.grid_cols} onChange={e => updateFloor({ grid_cols: Math.min(200, Math.max(1, Math.trunc(Number(e.target.value)) || 1)) })} className={input} />
                    </label>
                    <label className="text-xs font-bold text-gray-600">{t('shop.fp.gridRows')}
                      <input type="number" min={10} max={200} value={floor.grid_rows} onChange={e => updateFloor({ grid_rows: Math.min(200, Math.max(1, Math.trunc(Number(e.target.value)) || 1)) })} className={input} />
                    </label>
                  </div>
                  <button onClick={removeFloor} className={`${btn} border border-gray-200`}>
                    {publishedFloorIds.has(floor.id) ? t(floor.archived_at ? 'shop.fp.restoreFloor' : 'shop.fp.archiveFloor') : t('shop.fp.deleteFloor')}
                  </button>
                </section>
              ) : null}

              {selBox && (
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-xs font-bold text-gray-600">{t('shop.fp.gridCols')}
                    <input type="number" min={1} max={200} value={turned ? selBox.h : selBox.w} onChange={e => setSize('w', Number(e.target.value))} className={input} />
                  </label>
                  <label className="text-xs font-bold text-gray-600">{t('shop.fp.gridRows')}
                    <input type="number" min={1} max={200} value={turned ? selBox.w : selBox.h} onChange={e => setSize('h', Number(e.target.value))} className={input} />
                  </label>
                </div>
              )}
              {(selTable || selFixture) && (
                <div className="grid grid-cols-3 gap-2">
                  <button onClick={rotate} className={`${btn} bg-gray-100`} title={t('shop.fp.rotate')} aria-label={t('shop.fp.rotate')}><RotateCw size={16} /></button>
                  <button onClick={duplicate} className={`${btn} bg-gray-100`} title={t('shop.fp.duplicate')} aria-label={t('shop.fp.duplicate')}><Copy size={16} /></button>
                  <button onClick={remove} className={`${btn} bg-rose-50 text-rose-700`}
                    title={selTable && publishedIds.has(selTable.id) ? t(selTable.status === 'archived' ? 'shop.fp.restore' : 'shop.fp.archive') : t('shop.fp.delete')}
                    aria-label={selTable && publishedIds.has(selTable.id) ? t(selTable.status === 'archived' ? 'shop.fp.restore' : 'shop.fp.archive') : t('shop.fp.delete')}>
                    <Trash2 size={16} />
                  </button>
                </div>
              )}

              {(problems.errors.length > 0 || problems.warnings.length > 0) && (
                <section className="rounded-2xl border border-gray-200 bg-white p-4 text-sm flex flex-col gap-1">
                  <h3 className="font-bold mb-1">{t('shop.fp.problems')}</h3>
                  {problems.errors.map((p, i) => <p key={`e${i}`} className="text-rose-700">• {problemText(p)}</p>)}
                  {problems.warnings.map((p, i) => <p key={`w${i}`} className="text-amber-700">• {problemText(p)}</p>)}
                </section>
              )}
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
