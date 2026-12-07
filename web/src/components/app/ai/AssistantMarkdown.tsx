import { streamingMarkdownExtension } from '@tanstack/markdown/extensions/streaming'
import { Markdown, type MarkdownComponents } from '@tanstack/markdown/react'

// Ответы AI приходят потоком — расширение скрывает «пустые» хвостовые блоки
const extensions = [streamingMarkdownExtension()]

const components = {
  // Широкие таблицы скроллятся по горизонтали внутри пузыря, а не ломают вёрстку
  table(props) {
    return (
      <div className="my-2 overflow-x-auto rounded-xl border border-gray-200">
        <table {...props} className="w-full border-collapse text-left text-[13px]" />
      </div>
    )
  },
  a(props) {
    const external = /^https?:\/\//i.test(props.href || '')
    return (
      <a
        {...props}
        className="text-primary-deep underline underline-offset-2"
        rel={external ? 'nofollow noopener noreferrer' : props.rel}
        target={external ? '_blank' : props.target}
      />
    )
  },
} satisfies MarkdownComponents

const mdClasses = [
  'assistant-md text-sm leading-relaxed',
  '[&_p]:my-1 [&_ul]:my-1 [&_ol]:my-1 [&_ul]:list-disc [&_ol]:list-decimal [&_li]:ml-4',
  '[&_strong]:font-semibold [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_h1]:mt-2 [&_h2]:mt-2 [&_h3]:mt-2',
  '[&_code]:rounded [&_code]:bg-gray-100 [&_code]:px-1',
  '[&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-gray-100 [&_pre]:p-2 [&_pre_code]:bg-transparent [&_pre_code]:p-0',
  '[&_blockquote]:border-l-2 [&_blockquote]:border-gray-300 [&_blockquote]:pl-3 [&_blockquote]:text-gray-600',
  // Таблицы
  '[&_thead]:bg-gray-50 [&_th]:font-semibold [&_th]:text-gray-900',
  '[&_th]:px-3 [&_th]:py-2 [&_td]:px-3 [&_td]:py-2 [&_th]:align-top [&_td]:align-top',
  '[&_th]:border-b [&_th]:border-gray-200 [&_td]:border-t [&_td]:border-gray-100',
  '[&_tbody_tr:nth-child(even)]:bg-gray-50/60',
].join(' ')

export function AssistantMarkdown({ content }: { content: string }) {
  return (
    <div className={mdClasses}>
      <Markdown
        components={components}
        extensions={extensions}
        frontmatter={false}
        headingIds={false}
      >
        {content}
      </Markdown>
    </div>
  )
}
