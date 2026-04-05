import * as playwright from 'playwright'

export type EditorType = 'monaco' | 'codemirror6' | 'codemirror5' | 'ace' | 'textarea' | 'unknown'

export interface TypeOptions {
  delay?: number
  clearFirst?: boolean
  selector?: string
}

/**
 * Inspects the DOM to determine which code editor is present on the page.
 * @param frame - Playwright Page or Frame (use Frame for iframe-hosted editors)
 * @returns One of: 'monaco' | 'codemirror6' | 'codemirror5' | 'ace' | 'textarea' | 'unknown'
 */
export async function detectEditorType(
  frame: playwright.Page | playwright.Frame
): Promise<EditorType> {
  return frame.evaluate((): EditorType => {
    const win = window as any
    if (document.querySelector('.monaco-editor') && win.monaco) return 'monaco'
    const cm6El = document.querySelector('.cm-editor')
    if (cm6El && ('__cm_view' in cm6El || 'cmView' in cm6El)) return 'codemirror6'
    const cm5El = document.querySelector('.CodeMirror')
    if (cm5El && 'CodeMirror' in cm5El) return 'codemirror5'
    if (document.querySelector('.ace_editor') && win.ace) return 'ace'
    if (document.querySelector('textarea')) return 'textarea'
    return 'unknown'
  })
}

/**
 * Reads the current code from whatever editor is present on the page.
 * @param frame - Playwright Page or Frame
 * @param fileIndex - Zero-based index for multi-file editors (default 0)
 * @returns The code string, or null if unreadable
 */
export async function getEditorContent(
  frame: playwright.Page | playwright.Frame,
  fileIndex = 0
): Promise<string | null> {
  try {
    return await frame.evaluate((idx: number) => {
      try {
        const win = window as any
        // Monaco
        if (win.monaco?.editor) {
          const models = win.monaco.editor.getModels()
          if (models?.length > 0) {
            return models[idx]?.getValue() ?? models[0].getValue()
          }
          const editors = win.monaco.editor.getEditors?.()
          if (editors?.length > 0) {
            return editors[idx]?.getModel()?.getValue() ?? editors[0].getModel()?.getValue() ?? null
          }
        }
        // CM6
        const cm6Els = document.querySelectorAll('.cm-editor')
        const cm6El = (cm6Els[idx] ?? cm6Els[0]) as any
        if (cm6El) {
          const rawView = cm6El.__cm_view || cm6El.cmView
          if (rawView) {
            const view =
              rawView.view && typeof rawView.view.dispatch === 'function'
                ? rawView.view
                : typeof rawView.dispatch === 'function'
                  ? rawView
                  : null
            if (view) return view.state.doc.toString()
          }
        }
        // CM5
        const cm5El = document.querySelector('.CodeMirror') as any
        if (cm5El?.CodeMirror) return cm5El.CodeMirror.getValue()
        // Ace
        const aceEl = document.querySelector('.ace_editor') as any
        if (aceEl && win.ace) return win.ace.edit(aceEl).getValue()
        // Textarea
        const ta = document.querySelector('textarea') as HTMLTextAreaElement | null
        if (ta) return ta.value ?? ta.textContent ?? null
        return null
      } catch {
        return null
      }
    }, fileIndex)
  } catch {
    return null
  }
}

/**
 * Replaces all content in the detected editor with the provided code string.
 * @param frame - Playwright Page or Frame
 * @param code - The complete code string to write
 * @param fileIndex - Zero-based index for multi-file editors (default 0)
 * @returns A string describing the method used
 */
export async function setEditorContent(
  frame: playwright.Page | playwright.Frame,
  code: string,
  fileIndex = 0
): Promise<string> {
  // Wait for any editor to be visible
  await frame
    .waitForSelector('.monaco-editor, .cm-editor, .CodeMirror, .ace_editor, textarea', {
      timeout: 3000
    })
    .catch(() => {})

  const method = await frame.evaluate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (args: any) => {
      const [codeToWrite, idx] = args as [string, number]
      try {
        const win = window as any
        // Monaco
        if (win.monaco?.editor) {
          const models = win.monaco.editor.getModels()
          if (models?.length > 0) {
            ;(models[idx] ?? models[0]).setValue(codeToWrite)
            return 'monaco'
          }
          const editors = win.monaco.editor.getEditors?.()
          if (editors?.length > 0) {
            ;(editors[idx] ?? editors[0]).getModel()?.setValue(codeToWrite)
            return 'monaco'
          }
        }
        // CM6
        const cm6Els = document.querySelectorAll('.cm-editor')
        const cm6El = (cm6Els[idx] ?? cm6Els[0]) as any
        if (cm6El) {
          const rawView = cm6El.__cm_view || cm6El.cmView
          if (rawView) {
            const view =
              rawView.view && typeof rawView.view.dispatch === 'function'
                ? rawView.view
                : typeof rawView.dispatch === 'function'
                  ? rawView
                  : null
            if (view) {
              view.dispatch({
                changes: { from: 0, to: view.state.doc.length, insert: codeToWrite }
              })
              return 'codemirror6'
            }
          }
        }
        // CM5
        const cm5El = document.querySelector('.CodeMirror') as any
        if (cm5El?.CodeMirror) {
          cm5El.CodeMirror.setValue(codeToWrite)
          return 'codemirror5'
        }
        // Ace
        const aceEl = document.querySelector('.ace_editor') as any
        if (aceEl && win.ace) {
          win.ace.edit(aceEl).setValue(codeToWrite, -1)
          return 'ace'
        }
        // Textarea
        const ta = document.querySelector('textarea') as HTMLTextAreaElement | null
        if (ta) {
          ta.value = codeToWrite
          ta.dispatchEvent(new Event('input', { bubbles: true }))
          return 'textarea'
        }
        return null
      } catch {
        return null
      }
    },
    [code, fileIndex]
  )

  if (method) return method

  // Keyboard fallback — cast to Page since callers always pass a Page (Frame has no .keyboard)
  const kbPage = frame as playwright.Page
  const editorLocator = frame.locator('.monaco-editor, .cm-editor, .CodeMirror, .ace_editor').nth(fileIndex)
  await editorLocator.click({ timeout: 2000 }).catch(() => {})
  await kbPage.keyboard.press('Control+a')
  await kbPage.keyboard.type(code)
  return 'keyboard'
}

/**
 * Types code into the editor character-by-character using keyboard events.
 * Prefer this over setEditorContent when autocomplete, lint triggers, or
 * syntax highlighting must fire on each keystroke.
 * @param frame - Playwright Page or Frame
 * @param code - The code to type
 * @param options - { delay, clearFirst, selector }
 */
export async function typeIntoEditor(
  frame: playwright.Page | playwright.Frame,
  code: string,
  options?: TypeOptions
): Promise<void> {
  const delay = options?.delay ?? 15
  const clearFirst = options?.clearFirst !== false

  let targetSelector = options?.selector ?? null

  if (!targetSelector) {
    const editorType = await detectEditorType(frame)
    switch (editorType) {
      case 'codemirror6':
        targetSelector = '.cm-content'
        break
      case 'codemirror5':
        targetSelector = '.CodeMirror-code'
        break
      case 'monaco':
        targetSelector = '.monaco-editor .inputarea'
        break
      case 'ace':
        targetSelector = '.ace_text-input'
        break
      default:
        targetSelector = 'textarea'
    }
  }

  await frame.locator(targetSelector).first().click({ timeout: 3000 }).catch(() => {})

  // Frame does not have .keyboard; only Page does — cast to Page (safe: callers always pass a Page)
  const page = frame as playwright.Page
  if (clearFirst) {
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Delete')
  }

  await page.keyboard.type(code, { delay })
}
