import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import Placeholder from '@tiptap/extension-placeholder'
import { useState } from 'react'
import ImageLightbox from '@/components/ImageLightbox'

// Adds a transient `tempId` attribute so a pasted image's local blob: preview
// can be found again (by id, not by src - src is about to change) once its
// upload finishes and the real URL needs to be swapped in.
const PastedImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      tempId: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-temp-id'),
        renderHTML: (attrs: { tempId?: string | null }) => (attrs.tempId ? { 'data-temp-id': attrs.tempId } : {}),
      },
    }
  },
})

// Matches the near-black popup palette in KlineChart.tsx (duplicated rather
// than imported since these are presentation constants local to a component,
// not a shared lib module).
const BOX_BG = '#131316'
const BOX_BORDER = '#232329'
const TOOLBAR_BG = '#1a1a1e'

interface NoteEditorProps {
  onUploadImage?: (file: File | Blob) => Promise<{ url: string }>
  content: string
  onChange: (html: string) => void
  placeholder?: string
  autoFocus?: boolean
  // Forces the (otherwise content-shrunk) editable area to a minimum size -
  // unset for ChartPage's usage, which is happy to start small.
  minContentHeight?: string
  // Read-only viewing (ReviewPage's fill notes) - renders the same rich
  // content (including images) but blocks typing/pasting, and hides the
  // toolbar since there's nothing to format.
  editable?: boolean
}

function ToolbarButton({
  active,
  disabled,
  onClick,
  children,
}: {
  active: boolean
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onMouseDown={(e) => {
        e.preventDefault() // keep editor focus/selection intact
        if (!disabled) onClick()
      }}
      className="flex h-7 w-7 items-center justify-center rounded-md text-xs font-bold transition-colors enabled:hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-30"
      style={
        active
          ? { backgroundColor: 'var(--color-brand)', color: '#ffffff', cursor: 'pointer' }
          : { backgroundColor: 'transparent', color: '#8b8b93', cursor: disabled ? 'not-allowed' : 'pointer' }
      }
    >
      {children}
    </button>
  )
}

function ToolbarDivider() {
  return <div className="mx-1 h-5 w-px" style={{ backgroundColor: BOX_BORDER }} />
}

// Opens an image in the lightbox. Read-only: single click. Editable: double
// click, so a single click still just selects the image node (for deleting
// or replacing it) like a normal editor.
function imageSrcFromEvent(event: Event): string | null {
  const target = event.target
  if (!(target instanceof HTMLImageElement)) return null
  return target.getAttribute('src')
}

function NoteEditor({ onUploadImage, content, onChange, placeholder, autoFocus, minContentHeight, editable = true }: NoteEditorProps) {
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null)
  const editor = useEditor({
    extensions: [StarterKit, PastedImage, Placeholder.configure({ placeholder: placeholder ?? '' })],
    content,
    editable,
    autofocus: autoFocus ?? false,
    onUpdate: ({ editor }) => onChange(editor.getHTML()),
    editorProps: {
      attributes: { class: `tiptap-note text-xs text-white outline-none${editable ? '' : ' tiptap-note-readonly'}` },
      handleDOMEvents: {
        click: (view, event) => {
          if (view.editable) return false
          const src = imageSrcFromEvent(event)
          if (!src) return false
          setLightboxSrc(src)
          return true
        },
        dblclick: (view, event) => {
          if (!view.editable) return false
          const src = imageSrcFromEvent(event)
          if (!src) return false
          event.preventDefault()
          setLightboxSrc(src)
          return true
        },
      },
      handlePaste: (view, event) => {
        const items = event.clipboardData?.items
        if (!items) return false
        const imageItem = Array.from(items).find((item) => item.type.startsWith('image/'))
        if (!imageItem) return false
        const file = imageItem.getAsFile()
        if (!file) return false
        if (!onUploadImage) return false

        const localUrl = URL.createObjectURL(file)
        const tempId = crypto.randomUUID()
        const { state, dispatch } = view
        const node = state.schema.nodes.image.create({ src: localUrl, tempId })
        dispatch(state.tr.replaceSelectionWith(node))

        onUploadImage(file)
          .then(({ url }) => {
            const { state: curState, dispatch: curDispatch } = view
            curState.doc.descendants((n, pos) => {
              if (n.type.name === 'image' && n.attrs.tempId === tempId) {
                curDispatch(curState.tr.setNodeMarkup(pos, undefined, { ...n.attrs, src: url, tempId: null }))
                return false
              }
              return true
            })
            URL.revokeObjectURL(localUrl)
          })
          .catch((err: unknown) => console.error('image upload failed', err))

        return true
      },
    },
  })

  return (
    <div className="overflow-hidden rounded-xl" style={{ backgroundColor: BOX_BG, border: `1px solid ${BOX_BORDER}` }}>
      {editor && editable && (
        <div
          className="flex flex-wrap items-center gap-1 px-4 py-3"
          style={{ backgroundColor: TOOLBAR_BG, borderBottom: `1px solid ${BOX_BORDER}` }}
        >
          <ToolbarButton
            active={false}
            disabled={!editor.can().undo()}
            onClick={() => editor.chain().focus().undo().run()}
          >
            ↺
          </ToolbarButton>
          <ToolbarButton
            active={false}
            disabled={!editor.can().redo()}
            onClick={() => editor.chain().focus().redo().run()}
          >
            ↻
          </ToolbarButton>

          <ToolbarDivider />

          <ToolbarButton active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}>
            B
          </ToolbarButton>
          <ToolbarButton active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}>
            <span style={{ fontStyle: 'italic' }}>I</span>
          </ToolbarButton>
          <ToolbarButton active={editor.isActive('strike')} onClick={() => editor.chain().focus().toggleStrike().run()}>
            <span style={{ textDecoration: 'line-through' }}>S</span>
          </ToolbarButton>
          <ToolbarButton
            active={editor.isActive('heading', { level: 1 })}
            onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
          >
            H1
          </ToolbarButton>
          <ToolbarButton
            active={editor.isActive('heading', { level: 2 })}
            onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
          >
            H2
          </ToolbarButton>
          <ToolbarButton
            active={editor.isActive('blockquote')}
            onClick={() => editor.chain().focus().toggleBlockquote().run()}
          >
            “”
          </ToolbarButton>

          <ToolbarDivider />

          <ToolbarButton
            active={editor.isActive('bulletList')}
            onClick={() => editor.chain().focus().toggleBulletList().run()}
          >
            •
          </ToolbarButton>
          <ToolbarButton
            active={editor.isActive('orderedList')}
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
          >
            1.
          </ToolbarButton>
          <ToolbarButton active={false} onClick={() => editor.chain().focus().setHorizontalRule().run()}>
            —
          </ToolbarButton>
        </div>
      )}
      <div className="dark-scrollbar max-h-[60vh] overflow-y-auto px-5 py-4" style={{ minHeight: minContentHeight }}>
        <EditorContent editor={editor} />
      </div>
      {lightboxSrc && <ImageLightbox src={lightboxSrc} onClose={() => setLightboxSrc(null)} />}
    </div>
  )
}

export default NoteEditor
