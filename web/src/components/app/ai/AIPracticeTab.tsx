
import { FormEvent, KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../Buttons/Button';
import { Send, Square } from 'lucide-react';
import { AssistantMarkdown } from './AssistantMarkdown';

interface Message {
  role: 'user' | 'assistant';
  content: string;
}

interface AIPracticeTabProps {
  topic: string;
  messages: Message[];
  isLoading: boolean;
  suggestedPrompt?: string | null;
  onSendMessage: (message: string) => Promise<void> | void;
  /** Остановить текущий ответ AI */
  onStop?: () => void;
}

const MAX_TEXTAREA_HEIGHT = 160;

export function AIPracticeTab({ topic, messages, isLoading, suggestedPrompt, onSendMessage, onStop }: AIPracticeTabProps) {
  const [draft, setDraft] = useState('');
  const formRef = useRef<HTMLFormElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // Автоскролл к последнему сообщению
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [messages.length, isLoading]);

  // Авто-высота textarea под содержимое
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`;
  }, [draft]);

  const handleSubmit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!draft.trim() || isLoading) return;
    const payload = draft.trim();
    setDraft('');
    await onSendMessage(payload);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Esc — остановить генерацию ответа
    if (event.key === 'Escape' && isLoading && onStop) {
      event.preventDefault();
      onStop();
      return;
    }
    // Enter — отправить, Shift+Enter — новая строка. Не мешаем IME-вводу.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void handleSubmit();
    }
  };

  const handleUseSuggestedPrompt = () => {
    if (!suggestedPrompt) return;
    setDraft(suggestedPrompt);
    textareaRef.current?.focus();
  };

  return (
    <div className="flex h-[calc(100dvh-11rem)] min-h-[26rem] flex-col rounded-3xl bg-white p-6 shadow-sm">
      <div className="mb-4 shrink-0">
        <h2 className="text-lg font-semibold text-gray-900">AI-практика: {topic}</h2>
        <p className="text-sm text-gray-500">
          Общайся короткими фразами, задавай вопросы и повторяй новые слова. AI мягко поправит ошибки.
        </p>
        {suggestedPrompt && (
          <div className="mt-3 flex flex-col gap-2 rounded-2xl border border-dashed border-indigo-200 bg-indigo-50/40 p-3 text-xs text-indigo-700">
            <p className="font-semibold text-indigo-900">Предложенный промпт</p>
            <p className="line-clamp-3">{suggestedPrompt}</p>
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              onClick={handleUseSuggestedPrompt}
            >
              Вставить в поле
            </Button>
          </div>
        )}
      </div>

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-2xl border border-gray-100 bg-gray-50 p-4"
      >
        <div className="flex flex-col gap-3">
          {messages.map((message, index) => (
            <div
              key={index}
              className={`max-w-[80%] rounded-2xl px-4 py-2 text-sm ${
                message.role === 'assistant'
                  ? 'self-start bg-white text-gray-700 shadow-sm'
                  : 'self-end whitespace-pre-wrap break-words bg-primary-deep text-white shadow-sm'
              }`}
            >
              {message.role === 'assistant' ? (
                <AssistantMarkdown content={message.content} />
              ) : (
                message.content
              )}
            </div>
          ))}
          {isLoading && (
            <div className="self-start rounded-2xl bg-white px-4 py-2 text-sm text-gray-500 shadow-sm">
              {messages.length === 0 ? 'Печатает…' : 'AI думает...'}
            </div>
          )}
        </div>
      </div>

      <form
        ref={formRef}
        onSubmit={handleSubmit}
        className="mt-4 flex shrink-0 items-end gap-3"
      >
        <textarea
          ref={textareaRef}
          rows={1}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Ответь AI или задай вопрос... (Shift+Enter — новая строка)"
          className="flex-1 resize-none rounded-2xl border border-gray-200 px-4 py-2 text-sm leading-6 shadow-sm focus:border-primary-deep focus:outline-none focus:ring-2 focus:ring-primary-deep"
        />
        {isLoading && onStop ? (
          <Button
            type="button"
            variant="outline"
            onClick={onStop}
            leftIcon={<Square className="size-4 fill-current" />}
          >
            Стоп
          </Button>
        ) : (
          <Button
            type="submit"
            disabled={isLoading}
            variant="default"
            leftIcon={<Send className="size-4" />}
          >
            Отправить
          </Button>
        )}
      </form>
    </div>
  );
}

