import { createFileRoute } from '@tanstack/react-router'

import { OpenRouterProvider } from '#/lib/ai/llm'
import { getModelForTask, getOpenRouterToken } from '#/lib/ai/models'
import { buildTutorPrompt } from '#/lib/ai/tutor-prompt'
import { buildStudentContext } from '#/lib/ai/student-context'
import { getAdminClient } from '#/lib/hasura'
import { jsonError, requireUserId } from '#/lib/server/route-utils'

export const Route = createFileRoute('/api/ai/speaking')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const who = await requireUserId(request)
        if (who instanceof Response) return who

        try {
          const { messages, level, instructionLanguage, kickoff } = await request.json()

          const history = Array.isArray(messages) ? messages : []
          if (!kickoff && history.length === 0) {
            return jsonError('Invalid request body', 400)
          }

          const provider = new OpenRouterProvider({
            token: getOpenRouterToken(),
            model: getModelForTask('tutor'),
          })
          // Профиль ученика (weak verbs, due-слова, топ-ошибки) — нефатально при ошибках
          const studentContext = await buildStudentContext(
            getAdminClient(),
            who.userId,
          ).catch(() => undefined)
          const system = {
            role: 'system',
            content: buildTutorPrompt(
              level || 'A2',
              instructionLanguage || 'ru',
              studentContext,
            ),
          } as const
          const withSystem =
            history[0]?.role === 'system'
              ? history
              : kickoff && history.length === 0
                ? [system, { role: 'user' as const, content: 'Please greet me and ask the first question about the topic.' }]
                : [system, ...history]

          // Клиент может нажать «Стоп» до обращения к модели — тогда не тратим токены
          if (request.signal.aborted) {
            return new Response(null, { status: 499 })
          }

          // Стриминг: клиент получает токены по мере генерации,
          // а не ждёт полный ответ. request.signal прерывает запрос к OpenRouter,
          // если клиент отменил fetch.
          const stream = await provider.streamQuery(withSystem, { signal: request.signal })

          return new Response(stream, {
            headers: {
              'Content-Type': 'text/plain; charset=utf-8',
              'Cache-Control': 'no-cache',
            },
          })
        } catch (error: any) {
          if (request.signal.aborted) {
            return new Response(null, { status: 499 })
          }
          console.error('[API /ai/speaking] Error:', error)
          return Response.json(
            { error: error.message || 'An unexpected error occurred' },
            { status: 500 },
          )
        }
      },
    },
  },
})
