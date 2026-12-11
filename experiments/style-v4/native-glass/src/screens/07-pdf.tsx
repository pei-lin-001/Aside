import { useEffect, useMemo, useRef } from 'react'
import { Copy01Icon, GitBranchIcon, HighlighterIcon, NoteEditIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import katex from 'katex'
import { GlassButtonGroup, GlassButtonGroupItem } from '@/components/liquid-glass'
import { paper } from '@/content'
import { ControlBar } from '@/shell/ControlBar'
import { Sidebar } from '@/shell/Sidebar'
import { TitleRow } from '@/shell/TitleRow'
import { Window } from '@/shell/Window'
import type { ScreenProps } from '@/shell/types'
import { DocConversation } from './doc/DocConversation'
import { PaperText } from './doc/PaperText'
import { paperBody, paperConversation } from './doc/copy'
import './doc/doc.css'

export const meta = {
  id: '7',
  name: 'attention.pdf',
  title: '07 attention.pdf',
  motions: [{ name: '7-toolbar-in', delayMs: 40 }],
}

const noop = () => undefined

function Formula({ tex }: { tex: string }) {
  const html = useMemo(
    () => katex.renderToString(tex, { displayMode: true, throwOnError: false, output: 'html' }),
    [tex],
  )
  return <div className="doc-formula" dangerouslySetInnerHTML={{ __html: html }} />
}

/** The Scaled Dot-Product Attention diagram, drawn to the paper's ink rather than the UI's. */
function AttentionFigure() {
  return (
    <svg className="doc-figure" viewBox="0 0 300 216" role="img" aria-label="Scaled Dot-Product Attention 框图">
      <defs>
        <marker
          id="doc-pdf-arrow"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="5"
          markerHeight="5"
          orient="auto-start-reverse"
        >
          <path d="M0 0 10 5 0 10z" fill="#8e8e93" />
        </marker>
      </defs>

      {/* Q and K feed the first MatMul. */}
      <rect x="12" y="6" width="58" height="22" rx="3" className="doc-fig-box" />
      <text x="41" y="21" className="doc-fig-label">Q</text>
      <rect x="12" y="38" width="58" height="22" rx="3" className="doc-fig-box" />
      <text x="41" y="53" className="doc-fig-label">K</text>
      <path d="M70 17h20a24 24 0 0 1 24 12" className="doc-fig-line" markerEnd="url(#doc-pdf-arrow)" />
      <path d="M70 49h20a24 24 0 0 0 24-12" className="doc-fig-line" markerEnd="url(#doc-pdf-arrow)" />

      <rect x="114" y="8" width="74" height="22" rx="3" className="doc-fig-box" />
      <text x="151" y="23" className="doc-fig-label">MatMul</text>
      <rect x="114" y="44" width="74" height="22" rx="3" className="doc-fig-box" />
      <text x="151" y="59" className="doc-fig-label">Scale</text>
      <rect x="114" y="80" width="74" height="22" rx="3" className="doc-fig-box" />
      <text x="151" y="95" className="doc-fig-label">Mask (opt.)</text>
      <rect x="114" y="116" width="74" height="22" rx="3" className="doc-fig-box" />
      <text x="151" y="131" className="doc-fig-label">SoftMax</text>
      <rect x="114" y="152" width="74" height="22" rx="3" className="doc-fig-box" />
      <text x="151" y="167" className="doc-fig-label">MatMul</text>

      <path d="M151 30v14M151 66v14M151 102v14M151 138v14" className="doc-fig-line" markerEnd="url(#doc-pdf-arrow)" />

      {/* V joins the weighted values at the last MatMul. */}
      <rect x="228" y="152" width="58" height="22" rx="3" className="doc-fig-box" />
      <text x="257" y="167" className="doc-fig-label">V</text>
      <path d="M228 163h-40" className="doc-fig-line" markerEnd="url(#doc-pdf-arrow)" />
      <path d="M151 174v22" className="doc-fig-line" markerEnd="url(#doc-pdf-arrow)" />
      <text x="151" y="212" className="doc-fig-caption">Output</text>
    </svg>
  )
}

/** Opening attention.pdf: a sheet of paper in the middle plate, its conversation on the right. */
export default function PdfScreen({
  native,
  theme,
  barVisible,
  screens,
  onSelectScreen,
  onThemeChange,
  registerMotion,
}: ScreenProps) {
  // CSS keyframes, not a rAF-driven spring: a hidden window only paints when the screenshot
  // forces it, so a wall-clock animation still shows its middle; a JS spring would show frame 0.
  const toolbarRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    registerMotion({
      '7-toolbar-in': () => {
        const toolbar = toolbarRef.current
        if (!toolbar) return
        toolbar.removeAttribute('data-enter')
        void toolbar.offsetWidth
        toolbar.setAttribute('data-enter', 'true')
        void toolbar.offsetWidth
        // A hidden window paints once, when the screenshot asks for it; freeze the real keyframe
        // at its midpoint so the sample shows the toolbar half way in.
        for (const animation of toolbar.getAnimations()) {
          animation.pause()
          animation.currentTime = 150
        }
      },
    })
  }, [registerMotion])

  return (
    <Window native={native}>
      <TitleRow
        native={native}
        title="attention.pdf"
        subtitle="Transformer 精读"
        controls="none"
        tab="notes"
        onTabChange={noop}
        inspectorOpen={false}
        onToggleInspector={noop}
        onNewConversation={noop}
      />

      <div className="plates">
        <Sidebar selectedConversation="" selectedFile="paper" />

        <section className="plate plate--main plate--main-body">
          <div className="doc-paper-stage">
            <article className="doc-paper">
              <h1 className="doc-pdf-title">{paper.title}</h1>
              <p className="doc-pdf-authors">{paper.authors}</p>
              <p className="doc-pdf-abstract">
                <b>Abstract</b> <PaperText text={paper.abstract} />
              </p>

              <h2 className="doc-pdf-h2">{paper.section}</h2>
              <div className="doc-pdf-grid">
                <div className="doc-pdf-col">
                  {paperBody.left.map((paragraph) => (
                    <p key={paragraph}>
                      <PaperText text={paragraph} />
                    </p>
                  ))}
                </div>
                <div className="doc-pdf-col">
                  <div className="doc-pdf-selwrap">
                    <p className="doc-pdf-sel">
                      <span className="doc-pdf-hit"><PaperText text={paper.selected} /></span>
                    </p>
                    <div className="doc-toolbar" ref={toolbarRef}>
                      <GlassButtonGroup
                        aria-label="选区操作"
                        size="sm"
                        material="tinted"
                        className="bg-white/85 text-neutral-900"
                      >
                        <GlassButtonGroupItem aria-label="复制">
                          <HugeiconsIcon icon={Copy01Icon} />
                        </GlassButtonGroupItem>
                        <GlassButtonGroupItem aria-label="分支">
                          <HugeiconsIcon icon={GitBranchIcon} />
                        </GlassButtonGroupItem>
                        <GlassButtonGroupItem aria-label="笔记">
                          <HugeiconsIcon icon={NoteEditIcon} />
                        </GlassButtonGroupItem>
                        <GlassButtonGroupItem aria-label="高亮">
                          <HugeiconsIcon icon={HighlighterIcon} />
                        </GlassButtonGroupItem>
                      </GlassButtonGroup>
                    </div>
                  </div>
                  {paperBody.right.map((paragraph) => (
                    <p key={paragraph}>
                      <PaperText text={paragraph} />
                    </p>
                  ))}
                </div>
              </div>

              <figure className="doc-pdf-figure">
                <AttentionFigure />
                <figcaption>Figure 2: Scaled Dot-Product Attention.</figcaption>
              </figure>

              <h2 className="doc-pdf-h2">3.2.2 Multi-Head Attention</h2>
              <div className="doc-pdf-grid doc-pdf-grid--multi">
                {paperBody.multiHead.map((paragraph) => (
                  <p key={paragraph}>
                    <PaperText text={paragraph} />
                  </p>
                ))}
              </div>

              <Formula tex={'\\mathrm{MultiHead}(Q,K,V)=\\mathrm{Concat}(\\mathrm{head}_1,\\ldots,\\mathrm{head}_h)\\,W^O'} />
              <Formula tex={'\\mathrm{head}_i=\\mathrm{Attention}(QW_i^Q,\\;KW_i^K,\\;VW_i^V)'} />
            </article>
          </div>
        </section>

        <DocConversation
          source={<PaperText text={paper.selected} />}
          question={paperConversation.question}
          answer={paperConversation.answer}
        />
      </div>

      <ControlBar
        screens={screens}
        currentId={meta.id}
        onSelectScreen={onSelectScreen}
        theme={theme}
        onThemeChange={onThemeChange}
        visible={barVisible}
      />
    </Window>
  )
}
