import { useCallback, useEffect, useRef, useState } from 'react';
import { useHasyx } from '@/lib/compat/hasyx';

import {
  createAISession,
  updateAISession,
  getAISession,
} from '@/lib/hasura-queries';

interface Message {
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
}

interface UseAISessionOptions {
  userId?: string | null;
  type: 'speaking' | 'writing' | 'ai_practice';
  topic?: string;
  level?: string;
  instructionLanguage?: string;
  initialMessages?: Message[];
  suggestedPrompt?: string | null;
}

function messagesEqual(a: Message[], b: Message[]) {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].role !== b[i].role || a[i].content !== b[i].content || a[i].timestamp !== b[i].timestamp) {
      return false;
    }
  }
  return true;
}

/**
 * Читает потоковый text/plain ответ (/api/ai/speaking стримит токены),
 * вызывая onChunk с накопленным текстом по мере поступления.
 * Fallback на нестриминговый ответ — тоже поддерживается.
 */
async function streamText(response: Response, onChunk: (accumulated: string) => void): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    onChunk(text);
    return text;
  }
  const decoder = new TextDecoder();
  let acc = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    acc += decoder.decode(value, { stream: true });
    onChunk(acc);
  }
  return acc;
}

export function useAISession({
  userId,
  type,
  topic,
  level = 'A2',
  instructionLanguage = 'ru',
  initialMessages = [],
  suggestedPrompt,
}: UseAISessionOptions) {
  const hasyx = useHasyx();
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>(initialMessages);
  const [isLoading, setIsLoading] = useState(false);
  const kickoffStartedRef = useRef(false);
  const initialMessagesRef = useRef<Message[]>(initialMessages);
  const isLoadedFromSessionRef = useRef<boolean>(false);
  // Контроллер текущего запроса к AI — позволяет остановить генерацию
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    // Не перезаписывать сообщения, если они уже загружены из сессии
    if (isLoadedFromSessionRef.current) {
      return;
    }
    if (messagesEqual(initialMessagesRef.current, initialMessages)) {
      return;
    }
    initialMessagesRef.current = initialMessages;
    setMessages(initialMessages);
  }, [initialMessages]);

  const ensureSession = useCallback(async () => {
    if (!hasyx || !userId) return { id: null as string | null, loadedCount: 0 };
    if (sessionId) return { id: sessionId, loadedCount: 0 };

    const existingSession = await getAISession(hasyx, userId, type, topic);
    if (existingSession?.id) {
      setSessionId(existingSession.id);
      if (existingSession.conversation && Array.isArray(existingSession.conversation) && existingSession.conversation.length > 0) {
        const loadedMessages = existingSession.conversation as Message[];
        setMessages(loadedMessages);
        isLoadedFromSessionRef.current = true;
        initialMessagesRef.current = loadedMessages;
        return { id: existingSession.id, loadedCount: loadedMessages.length };
      }
      return { id: existingSession.id, loadedCount: 0 };
    }

    const result = await createAISession(hasyx, userId, type, topic);
    if (result?.id) {
      setSessionId(result.id);
      return { id: result.id as string, loadedCount: 0 };
    }
    return { id: null, loadedCount: 0 };
  }, [hasyx, userId, type, topic, sessionId]);

  const sendMessage = useCallback(async (content: string) => {
    if (!content.trim()) return;
    if (!userId) return;

    const userMessage: Message = {
      role: 'user',
      content: content.trim(),
      timestamp: new Date().toISOString(),
    };

    const nextMessages = [...messages, userMessage];
    setMessages(nextMessages);
    setIsLoading(true);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    // Накопленный текст стрима — нужен, чтобы сохранить частичный ответ при остановке
    let partial = '';

    try {
      await ensureSession();

      const endpoint =
        type === 'speaking' || type === 'ai_practice'
          ? '/api/ai/speaking'
          : '/api/ai/check-writing';

      // Для speaking/ai_practice отправляем messages, для writing - text/topic/level
      const requestBody =
        type === 'speaking' || type === 'ai_practice'
          ? {
              messages: nextMessages.map((m) => ({
                role: m.role,
                content: m.content,
              })),
              level: level || 'A2',
              instructionLanguage: instructionLanguage || 'ru',
            }
          : {
              userId: userId || '',
              topic: topic || 'Практика',
              level: level || 'A2',
              conversationHistory: nextMessages.map((m) => ({
                role: m.role,
                content: m.content,
              })),
              text: content,
            };

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorBody = await response.json().catch(() => ({}));
        throw new Error(errorBody.error || `Ошибка сервера: ${response.status}`);
      }

      let aiText: string | undefined;

      if (type === 'writing') {
        // Для writing парсим JSON ответ
        const responseJson = await response.json();
        // API /api/ai/check-writing возвращает структуру:
        // { overall_quality, specific_areas_for_improvement, suggestions, errors_or_typos, rating }
        const fb = responseJson as {
          overall_quality?: string;
          specific_areas_for_improvement?: string[];
          suggestions?: string[];
          errors_or_typos?: string[];
          rating?: number;
        } | undefined;

        if (fb && (fb.overall_quality || fb.rating !== undefined || fb.suggestions || fb.errors_or_typos)) {
          const parts: string[] = [];

          if (typeof fb.rating === 'number') {
            parts.push(`Оценка: ${fb.rating}/5`);
          }

          if (fb.overall_quality) {
            parts.push(`Общий отзыв: ${fb.overall_quality}`);
          }

          if (Array.isArray(fb.specific_areas_for_improvement) && fb.specific_areas_for_improvement.length > 0) {
            const improvementsText = fb.specific_areas_for_improvement
              .map((item, idx) => `${idx + 1}. ${item}`)
              .join('\n');
            parts.push('Области для улучшения:\n' + improvementsText);
          }

          if (Array.isArray(fb.suggestions) && fb.suggestions.length > 0) {
            const suggestionsText = fb.suggestions
              .map((item, idx) => `${idx + 1}. ${item}`)
              .join('\n');
            parts.push('Предложения:\n' + suggestionsText);
          }

          if (Array.isArray(fb.errors_or_typos) && fb.errors_or_typos.length > 0) {
            const errorsText = fb.errors_or_typos
              .map((item, idx) => `${idx + 1}. ${item}`)
              .join('\n');
            parts.push('Ошибки и опечатки:\n' + errorsText);
          }

          aiText = parts.join('\n\n');
        } else {
          // fallback к старому формату, если структура другая
          aiText = responseJson?.correctedText || responseJson?.message;
        }
      } else {
        // speaking / ai_practice - API стримит plain text; показываем токены по мере поступления
        const contentType = response.headers.get('content-type');
        if (contentType?.includes('text/plain')) {
          aiText = await streamText(response, (acc) => {
            partial = acc;
            setMessages([
              ...nextMessages,
              {
                role: 'assistant',
                content: acc,
                timestamp: new Date().toISOString(),
              },
            ]);
          });
        } else {
          // Если вернули JSON (на будущее)
          const responseJson = await response.json();
          aiText = responseJson?.message || responseJson?.content;
        }
      }

      const aiMessage: Message = {
        role: 'assistant',
        content: aiText || 'Я пока не знаю, что ответить. Попробуй сформулировать иначе!',
        timestamp: new Date().toISOString(),
      };

      const updated = [...nextMessages, aiMessage];
      setMessages(updated);

      if (sessionId) {
        await updateAISession(hasyx, sessionId, {
          conversation: updated,
        });
      }
    } catch (error: any) {
      if (controller.signal.aborted) {
        // Пользователь остановил генерацию: оставляем то, что успело прийти
        const stopped: Message[] = partial.trim()
          ? [...nextMessages, { role: 'assistant', content: partial, timestamp: new Date().toISOString() }]
          : nextMessages;
        setMessages(stopped);
        if (sessionId && hasyx) {
          await updateAISession(hasyx, sessionId, { conversation: stopped }).catch(() => {});
        }
        return;
      }
      console.error('Failed to send message:', error);
      const errorMessage: Message = {
        role: 'assistant',
        content: `Произошла ошибка: ${error?.message || 'Не удалось отправить сообщение'}. Попробуй ещё раз.`,
        timestamp: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, errorMessage]);
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setIsLoading(false);
      }
    }
  }, [type, topic, level, instructionLanguage, messages, ensureSession, hasyx, sessionId, userId]);

  const startSession = useCallback(async () => {
    const session = await ensureSession();
    if (!session.id) return;
    if (type !== 'speaking' && type !== 'ai_practice') return;
    if (session.loadedCount > 0) return;
    if (initialMessagesRef.current.length > 0) return;
    if (kickoffStartedRef.current) return;
    kickoffStartedRef.current = true;

    setIsLoading(true);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    let partial = '';
    try {
      const response = await fetch('/api/ai/speaking', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kickoff: true,
          messages: [],
          level: level || 'A2',
          instructionLanguage: instructionLanguage || 'ru',
        }),
      });
      if (!response.ok) {
        const errorBody = await response.json().catch(() => ({}));
        throw new Error(errorBody.error || `Ошибка сервера: ${response.status}`);
      }
      // kickoff тоже стримится — показываем приветствие по мере генерации
      const aiText = await streamText(response, (acc) => {
        partial = acc;
        setMessages([
          {
            role: 'assistant',
            content: acc,
            timestamp: new Date().toISOString(),
          },
        ]);
      });
      const aiMessage: Message = {
        role: 'assistant',
        content: aiText || 'Hi! How are you today?',
        timestamp: new Date().toISOString(),
      };
      setMessages([aiMessage]);
      if (session.id && hasyx) {
        await updateAISession(hasyx, session.id, { conversation: [aiMessage] });
      }
    } catch (error: any) {
      if (controller.signal.aborted) {
        // Остановлено пользователем: сохраняем частичное приветствие, повторный kickoff не запускаем
        if (partial.trim()) {
          const aiMessage: Message = { role: 'assistant', content: partial, timestamp: new Date().toISOString() };
          setMessages([aiMessage]);
          if (hasyx) {
            await updateAISession(hasyx, session.id, { conversation: [aiMessage] }).catch(() => {});
          }
        } else {
          setMessages([]);
        }
        return;
      }
      console.error('Failed to kickoff AI session:', error);
      kickoffStartedRef.current = false;
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setIsLoading(false);
      }
    }
  }, [ensureSession, type, level, instructionLanguage, hasyx]);

  const endSession = useCallback(
    async (feedback?: any) => {
      if (!sessionId || !hasyx || messages.length === 0) return;

      const durationMinutes = Math.max(
        1,
        Math.round(
          (new Date().getTime() - new Date(messages[0].timestamp).getTime()) / 60000
        )
      );

      await updateAISession(hasyx, sessionId, {
        conversation: messages,
        feedback,
        duration_minutes: durationMinutes,
        ended_at: new Date().toISOString(),
      });
    },
    [hasyx, sessionId, messages]
  );

  const stopGeneration = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  // Прерываем запрос при размонтировании (уход со страницы)
  useEffect(() => () => abortRef.current?.abort(), []);

  const resetSession = useCallback(() => {
    setSessionId(null);
    setMessages([]);
  }, []);

  return {
    messages,
    isLoading,
    startSession,
    sendMessage,
    stopGeneration,
    endSession,
    resetSession,
    suggestedPrompt,
    hasSession: Boolean(sessionId),
  };
}