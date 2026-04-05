import { randomUUID } from 'node:crypto'
import type * as playwright from 'playwright'
import { getCDPBrowser } from './cdpConnectionManager'
import type { RecordedStep } from './workflowSchema'

// ── Types ─────────────────────────────────────────────────────────────────────

interface RawAction {
  type: 'click' | 'input' | 'change' | 'keydown' | 'navigate'
  selector?: string
  selectorConfidence?: number
  selectorFallbacks?: string[]
  x?: number
  y?: number
  value?: string
  key?: string
  url?: string
  sensitive?: boolean
  ts: number
  pageUrl?: string
}

type StepCallback = (step: RecordedStep) => void

// ── State ─────────────────────────────────────────────────────────────────────

let _callback: StepCallback | null = null
let _stepCounter = 0
let _capturing = false
const _lastInputBySelector = new Map<string, number>()
const _inputDebounce = new Map<string, ReturnType<typeof setTimeout>>()

// ── Raw → RecordedStep ────────────────────────────────────────────────────────

function rawToStep(raw: RawAction): RecordedStep | null {
  if (!_capturing) return null

  const id = randomUUID()
  const stepNumber = ++_stepCounter
  const url = raw.pageUrl || raw.url || ''

  switch (raw.type) {
    case 'click': {
      // Suppress click if input on same selector arrived within 100 ms
      const lastInput = raw.selector ? _lastInputBySelector.get(raw.selector) : undefined
      if (lastInput !== undefined && raw.ts - lastInput < 100) return null

      return {
        id,
        stepNumber,
        toolName: 'click_element',
        toolInput: { selector: raw.selector, x: raw.x, y: raw.y },
        primarySelector: raw.selector,
        selectorFallbacks: raw.selectorFallbacks ?? [],
        timingMs: 0,
        result: '',
        url,
        replayable: true,
      }
    }

    case 'input':
    case 'change': {
      if (raw.selector) _lastInputBySelector.set(raw.selector, raw.ts)
      return {
        id,
        stepNumber,
        toolName: 'fill_field',
        toolInput: {
          selector: raw.selector,
          value: raw.sensitive ? '[SENSITIVE]' : (raw.value ?? ''),
        },
        primarySelector: raw.selector,
        selectorFallbacks: raw.selectorFallbacks ?? [],
        timingMs: 0,
        result: '',
        url,
        replayable: true,
      }
    }

    case 'keydown': {
      return {
        id,
        stepNumber,
        toolName: 'press_key',
        toolInput: { key: raw.key ?? '' },
        primarySelector: undefined,
        selectorFallbacks: [],
        timingMs: 0,
        result: '',
        url,
        replayable: true,
      }
    }

    case 'navigate': {
      return {
        id,
        stepNumber,
        toolName: 'navigate',
        toolInput: { url: raw.url ?? '' },
        primarySelector: undefined,
        selectorFallbacks: [],
        timingMs: 0,
        result: '',
        url: raw.url ?? '',
        replayable: true,
      }
    }

    default:
      return null
  }
}

// ── Raw event handler ─────────────────────────────────────────────────────────

function handleRaw(raw: RawAction): void {
  if (!_capturing || !_callback) return

  // Debounce input/change events by 150 ms per selector
  if (raw.type === 'input' || raw.type === 'change') {
    const key = raw.selector ?? '__unknown__'
    const existing = _inputDebounce.get(key)
    if (existing) clearTimeout(existing)
    _inputDebounce.set(key, setTimeout(() => {
      _inputDebounce.delete(key)
      const step = rawToStep(raw)
      if (step && _callback) _callback(step)
    }, 150))
    return
  }

  const step = rawToStep(raw)
  if (step && _callback) _callback(step)
}

// ── DOM injection script ──────────────────────────────────────────────────────

const INIT_SCRIPT = `
(function () {
  if (window.__webagentCaptureInstalled) return;
  window.__webagentCaptureInstalled = true;

  function getSelector(el) {
    if (!el || el.nodeType !== 1) return { value: '', confidence: 0 };

    if (el.dataset && el.dataset.testid)
      return { value: '[data-testid="' + el.dataset.testid + '"]', confidence: 0.95 };

    var ariaLabel = el.getAttribute('aria-label');
    if (ariaLabel)
      return { value: '[aria-label="' + ariaLabel.replace(/"/g, '\\"') + '"]', confidence: 0.85 };

    if (el.id)
      return { value: '#' + CSS.escape(el.id), confidence: 0.80 };

    var name = el.getAttribute('name');
    if (name)
      return { value: '[name="' + name + '"]', confidence: 0.70 };

    // CSS depth <= 3
    function cssPath(e, depth) {
      if (!e || e === document.body || depth === 0) return e && e.tagName ? e.tagName.toLowerCase() : '';
      var tag = e.tagName.toLowerCase();
      var parent = e.parentElement;
      if (!parent) return tag;
      var siblings = Array.from(parent.children).filter(function(c) { return c.tagName === e.tagName; });
      var nth = siblings.length > 1 ? ':nth-of-type(' + (siblings.indexOf(e) + 1) + ')' : '';
      var parentSel = cssPath(parent, depth - 1);
      return (parentSel ? parentSel + ' > ' : '') + tag + nth;
    }
    var css = cssPath(el, 3);
    if (css) return { value: css, confidence: 0.60 };

    // XPath
    function xpathOf(e) {
      var parts = [];
      var cur = e;
      while (cur && cur.nodeType === 1) {
        var tag = cur.tagName.toLowerCase();
        var par = cur.parentElement;
        if (!par) { parts.unshift(tag); break; }
        var sibs = Array.from(par.children).filter(function(c) { return c.tagName === cur.tagName; });
        parts.unshift(sibs.length > 1 ? tag + '[' + (sibs.indexOf(cur) + 1) + ']' : tag);
        cur = par;
      }
      return '/' + parts.join('/');
    }
    return { value: xpathOf(el), confidence: 0.30 };
  }

  function isSensitive(el) {
    return el.type === 'password' ||
      /password|card|cvv|ssn|credit|secret/i.test(el.name || '') ||
      /password|card|cvv|ssn|credit|secret/i.test(el.id || '');
  }

  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || t.nodeType !== 1) return;
    var sel = getSelector(t);
    window.__webagentCapture({
      type: 'click',
      selector: sel.value,
      selectorConfidence: sel.confidence,
      selectorFallbacks: [],
      x: e.clientX,
      y: e.clientY,
      ts: Date.now(),
      pageUrl: window.location.href,
    });
  }, true);

  document.addEventListener('input', function (e) {
    var t = e.target;
    if (!t || t.nodeType !== 1) return;
    var sel = getSelector(t);
    var sensitive = isSensitive(t);
    window.__webagentCapture({
      type: 'input',
      selector: sel.value,
      selectorConfidence: sel.confidence,
      selectorFallbacks: [],
      value: sensitive ? '[SENSITIVE]' : (t.value || ''),
      sensitive: sensitive,
      ts: Date.now(),
      pageUrl: window.location.href,
    });
  }, true);

  document.addEventListener('change', function (e) {
    var t = e.target;
    if (!t || t.nodeType !== 1) return;
    var sel = getSelector(t);
    var sensitive = isSensitive(t);
    window.__webagentCapture({
      type: 'change',
      selector: sel.value,
      selectorConfidence: sel.confidence,
      selectorFallbacks: [],
      value: sensitive ? '[SENSITIVE]' : (t.value || t.checked + '' || ''),
      sensitive: sensitive,
      ts: Date.now(),
      pageUrl: window.location.href,
    });
  }, true);

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === 'Tab' || e.key === 'Escape') {
      window.__webagentCapture({
        type: 'keydown',
        key: e.key,
        ts: Date.now(),
        pageUrl: window.location.href,
      });
    }
  }, true);
})();
`

// ── Page instrumentation ──────────────────────────────────────────────────────

async function instrumentPage(page: playwright.Page): Promise<void> {
  try {
    await page.exposeFunction('__webagentCapture', (raw: RawAction) => handleRaw(raw))
  } catch {
    // Already registered — skip (HMR-safe guard)
  }

  await page.addInitScript(INIT_SCRIPT)

  // Evaluate immediately for already-loaded pages
  try {
    await page.evaluate(INIT_SCRIPT)
  } catch {
    // Page might not be navigated yet — init script covers future navigations
  }

  // Capture main-frame navigations
  page.on('framenavigated', (frame) => {
    if (!_capturing || !_callback) return
    if (frame !== page.mainFrame()) return
    const url = frame.url()
    if (!url || url === 'about:blank') return
    const step = rawToStep({ type: 'navigate', url, ts: Date.now(), pageUrl: url })
    if (step && _callback) _callback(step)
  })
}

// ── Public API ────────────────────────────────────────────────────────────────

export function startCapturing(onAction: (step: RecordedStep) => void): void {
  _callback = onAction
  _capturing = true
  _stepCounter = 0
  _lastInputBySelector.clear()
  for (const t of _inputDebounce.values()) clearTimeout(t)
  _inputDebounce.clear()

  const browser = getCDPBrowser()
  if (!browser) {
    console.warn('[actionRecorder] No CDP browser connected — instrumentation deferred')
    return
  }

  const contexts = browser.contexts()
  if (!contexts.length) return

  const ctx = contexts[0]
  for (const page of ctx.pages()) {
    instrumentPage(page).catch(err => console.error('[actionRecorder] instrumentPage error:', err))
  }

  // Instrument pages opened after recording starts
  ctx.on('page', (page) => {
    if (!_capturing) return
    instrumentPage(page).catch(err => console.error('[actionRecorder] new page error:', err))
  })
}

export function stopCapturing(): void {
  _capturing = false
  _callback = null
  for (const t of _inputDebounce.values()) clearTimeout(t)
  _inputDebounce.clear()
}

export function clearCapture(): void {
  _stepCounter = 0
  _lastInputBySelector.clear()
}
