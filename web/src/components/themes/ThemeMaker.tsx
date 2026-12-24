import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { askForThemes, cancelThemes, canMake, MakerError, oldText, pickServer, useMakerServers, type MakerServer } from '../../services/themeMaker';
import { readThemeCode } from '../../themes/code';
import type { ThemeSpec } from '../../themes/spec';
import { calmer, darker, neighbours, threeOf, wilder } from '../../themes/tweak';
import { MAX_THEME_AVOID, MAX_THEME_PROMPT } from '../../types/theme';
import { ThemePicture } from './ThemeCard';
import { ThemeSheet } from './ThemeSheet';
import { specLook } from './look';

interface MakerSet {
  specs: ThemeSpec[];
  /** The chosen one. */
  at: number;
  /** "More like this" goes on from here. */
  like?: { id: string; n: number };
}

interface ThemeMakerProps {
  away: boolean;
  onTry: (specs: ThemeSpec[], at: number) => void;
  /** The one that was on the app last, by "Next". */
  tried: number | null;
  onKeep: (spec: ThemeSpec) => void;
  /** Why Keep did not work. */
  problem: string | null;
  onAdjust: (spec: ThemeSpec, done: (spec: ThemeSpec) => void) => void;
  onClose: () => void;
}

const EXAMPLES = ['Rainy Tokyo at night', 'Grandma\u2019s kitchen in the morning', 'Abandoned space station', 'Cherry blossom in the snow', 'Old library by candlelight'];

/** Until the app is closed: leaving by mistake costs neither the words nor the themes. */
interface Memory { text: string; asked: string; set: MakerSet | null; past: MakerSet[]; server: string | null }
const EMPTY: Memory = { text: '', asked: '', set: null, past: [], server: null };
let memory = EMPTY;
export const forgetMaker = (): void => { memory = EMPTY; };

function whyNot(servers: MakerServer[], server: MakerServer | null): string {
  if (!servers.length || !server) return 'Not connected to a server. Describing a theme needs one; everything else here works without.';
  if (server.status === null) return `Asking ${server.name}\u2026`;
  if (server.status === 'old') return oldText(server.name);
  return `${server.status.message ?? 'Not possible on this server right now.'} Endless themes work without it.`;
}

/** "Make a theme": from a description, or from a code somebody sent. Never touches the theme in use. */
export function ThemeMaker({ away, onTry, tried, onKeep, problem, onAdjust, onClose }: ThemeMakerProps) {
  const { servers, refresh } = useMakerServers();
  const [text, setText] = useState(memory.text);
  const [asked, setAsked] = useState(memory.asked);
  const [set, setSet] = useState(memory.set);
  const [past, setPast] = useState(memory.past);
  const [choice, setChoice] = useState(memory.server);
  const [fromChosen, setFromChosen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [code, setCode] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const results = useRef<HTMLDivElement>(null);

  useEffect(() => { memory = { text, asked, set, past, server: choice }; }, [text, asked, set, past, choice]);
  useEffect(() => { if (tried !== null) setSet((s) => (s && tried < s.specs.length ? { ...s, at: tried } : s)); }, [tried]);

  const server = pickServer(servers, choice);
  const ready = !!server && canMake(server);
  const status = server && typeof server.status === 'object' ? server.status : null;

  // The last question counts; leaving drops the answer and stops the request on the server.
  const turn = useRef(0);
  const asking = useRef<string | null>(null);
  const stop = () => {
    turn.current++;
    if (asking.current) cancelThemes(asking.current);
    asking.current = null;
  };
  const stopRef = useRef(stop);
  stopRef.current = stop;
  useEffect(() => () => stopRef.current(), []);

  const put = (next: MakerSet, said: string) => {
    if (set) setPast((p) => [...p.slice(-20), set]);
    setSet(next);
    setNote(said);
  };
  const names = (specs: ThemeSpec[]) => specs.map((s) => s.name).join(', ');

  const ask = async () => {
    const prompt = text.trim();
    if (!prompt || busy || !server || !ready) return;
    stop();
    const mine = turn.current;
    asking.current = server.id;
    field.current?.blur(); // the soft keyboard would cover the answer
    setBusy(true);
    setError(null);
    setNote('Making three themes\u2026');
    try {
      const chosen = set?.specs[set.at];
      const shown = prompt === asked ? [...past.flatMap((p) => p.specs), ...(set?.specs ?? [])].slice(-MAX_THEME_AVOID) : [];
      const answer = await askForThemes(server, { prompt, ...(fromChosen && chosen ? { base: chosen } : {}), ...(shown.length ? { avoid: shown } : {}) });
      if (mine !== turn.current) return;
      const specs = threeOf(answer);
      if (!specs.length) throw new MakerError('The answer held no usable theme. Try again, or use other words.');
      put({ specs, at: 0 }, `Three themes: ${names(specs)}.`);
      setAsked(prompt);
      setFromChosen(false);
      requestAnimationFrame(() => results.current?.scrollIntoView?.({ block: 'nearest' }));
    } catch (err) {
      if (mine !== turn.current) return;
      setNote('');
      setError(err instanceof MakerError ? err.message : 'That did not work. Your text is still here.');
      if (err instanceof MakerError && err.code && ['budget', 'off', 'no_provider', 'offline'].includes(err.code)) refresh();
    } finally {
      if (mine === turn.current) {
        asking.current = null;
        setBusy(false);
      }
    }
  };
  const halt = () => { stop(); setBusy(false); setNote('Stopped.'); };

  const submit = (e: FormEvent) => { e.preventDefault(); void ask(); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    void ask();
  };

  const swap = (spec: ThemeSpec, said: string) => { if (set) put({ specs: set.specs.map((s, i) => (i === set.at ? spec : s)), at: set.at }, said); };
  const step = (f: (s: ThemeSpec) => ThemeSpec | null, word: string) => {
    if (!set) return;
    const next = f(set.specs[set.at]);
    if (next) swap(next, `${next.name}, ${word}.`);
    else setNote(`${set.specs[set.at].name} cannot get any ${word}.`);
  };
  const more = () => {
    if (!set) return;
    const base = set.specs[set.at];
    const { specs, n } = neighbours(base, set.like?.id === base.id ? set.like.n : 0);
    put({ specs, at: 0, like: { id: base.id, n } }, `${base.name} and two like it: ${names(specs.slice(1))}.`);
  };
  const undo = () => {
    const before = past[past.length - 1];
    if (!before) return;
    setPast((p) => p.slice(0, -1));
    setSet(before);
    setNote(`Back to ${names(before.specs)}.`);
  };

  const found = useMemo(() => (code.trim() ? readThemeCode(code) : null), [code]);
  const looks = useMemo(() => set?.specs.map(specLook) ?? [], [set?.specs]);
  const chosen = set?.specs[set.at];

  return (
    <ThemeSheet title="Make a theme" onClose={onClose} away={away}>
      <form onSubmit={submit}>
        <label className="tg-field"><span>Describe it</span>
          <textarea ref={field} rows={2} value={text} maxLength={MAX_THEME_PROMPT} readOnly={busy} enterKeyHint="go" placeholder="A place, a mood, a thing, colours you like" aria-describedby="tg-sent"
            onChange={(e) => setText(e.target.value)} onKeyDown={onKey} />
        </label>
        {text.length > MAX_THEME_PROMPT - 60 && <p className="tg-note">{MAX_THEME_PROMPT - text.length} characters left</p>}
        <div className="tg-chips tg-chips--row" role="group" aria-label="Examples">
          {EXAMPLES.map((x) => <button key={x} type="button" className="tg-chip" disabled={busy} onClick={() => setText(x)}>{x}</button>)}
        </div>
        {servers.length > 1 && (
          <label className="tg-field tg-field--row"><span>Ask</span>
            <select value={server?.id ?? ''} disabled={busy} onChange={(e) => { setChoice(e.target.value); setError(null); }}>
              {servers.map((s) => <option key={s.id} value={s.id}>{s.name}{s.status === null || canMake(s) ? '' : ' (not possible)'}</option>)}
            </select>
          </label>
        )}
        {chosen && (
          <label className="tg-check"><input type="checkbox" checked={fromChosen} disabled={busy} onChange={(e) => setFromChosen(e.target.checked)} />Change {chosen.name} instead of starting new</label>
        )}
        <p className="tg-note" id="tg-sent" role={ready ? undefined : 'status'}>
          {ready && status
            ? `Your words are sent to ${status.provider ?? 'the AI provider'}${status.model ? ` (${status.model})` : ''}, the AI that Herald uses on ${server.name}, and count toward its budget.`
            : whyNot(servers, server)}
        </p>
        <div className="tg-acts">
          {busy
            ? <button key="stop" type="button" className="tg-action" onClick={halt}>Stop</button>
            : <button key="go" type="submit" className="tg-action tg-action--main" disabled={!ready || !text.trim()}>{fromChosen && chosen ? 'Change it' : 'Make three'}</button>}
          {busy && <span className="tg-busy">Making three themes. This takes a few seconds{'\u2026'}</span>}
        </div>
      </form>
      {error && <p className="tg-error" role="alert">{error}</p>}
      {problem && <p className="tg-error" role="alert">{problem}</p>}
      <span className="sr-status" role="status">{note}</span>

      {set && chosen && (
        <div ref={results} className="tg-results">
          <div className="tg-three" role="group" aria-label="Your three themes">
            {looks.map((look, i) => (
              <button key={i} type="button" className="tg-card" aria-pressed={i === set.at} aria-label={`${look.name}. ${look.description}`} onClick={() => { setSet({ ...set, at: i }); setNote(''); }}>
                <span className="tg-frame"><ThemePicture look={look} /></span>
                <span className="tg-name">{look.name}</span>
              </button>
            ))}
          </div>
          <div className="tg-acts">
            <button type="button" className="tg-action tg-action--main" onClick={() => onTry(set.specs, set.at)}>See it on the app</button>
            <button type="button" className="tg-action" aria-label={`Keep ${chosen.name}`} onClick={() => onKeep(chosen)}>Keep</button>
            <button type="button" className="tg-action" aria-label={`Adjust ${chosen.name}`} onClick={() => onAdjust(chosen, (s) => swap(s, `${s.name}, adjusted.`))}>Adjust</button>
          </div>
          <div className="tg-chips" role="group" aria-label={`Change ${chosen.name}`}>
            <button type="button" className="tg-chip" onClick={more}>More like this</button>
            <button type="button" className="tg-chip" onClick={() => step(darker, 'darker')}>Darker</button>
            <button type="button" className="tg-chip" onClick={() => step(calmer, 'calmer')}>Calmer</button>
            <button type="button" className="tg-chip" onClick={() => step(wilder, 'wilder')}>Wilder</button>
            <button type="button" className="tg-chip" disabled={!past.length} onClick={undo}>Undo</button>
            <button type="button" className="tg-chip" disabled={busy || !ready || !text.trim()} onClick={() => { void ask(); }}>Try again</button>
          </div>
          {/* Seen as well as read out. */}
          <p className="tg-note" aria-hidden="true">{busy ? '' : note}</p>
        </div>
      )}

      <div className="tg-code">
        <label className="tg-field"><span>Or paste a code</span>
          <textarea rows={2} value={code} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="cmp1:&hellip;" aria-describedby="tg-code-state" onChange={(e) => setCode(e.target.value)} />
        </label>
        <p className="tg-note" id="tg-code-state" role="status">{!found ? 'Themes under Yours have a Copy code button.' : 'error' in found ? found.error : `${found.spec.name}. Nothing is saved yet.`}</p>
        {found && 'spec' in found && (
          <>
            <div className="tg-live"><span className="tg-frame"><ThemePicture look={specLook(found.spec)} /></span></div>
            <div className="tg-acts">
              <button type="button" className="tg-action tg-action--main" onClick={() => onTry([found.spec], 0)}>See it on the app</button>
              <button type="button" className="tg-action" aria-label={`Keep ${found.spec.name}`} onClick={() => onKeep(found.spec)}>Keep</button>
            </div>
          </>
        )}
      </div>
    </ThemeSheet>
  );
}
