# response.start

```ts
{
    op: "response.start";
}
```

## Example 1: Anthropic `message_start` lowered to OpenAI's Responses API

An Anthropic Messages `message_start` stream event lowered to an OpenAI Responses `response.created` event.

**In**

```json
{
    "type": "message_start",
    "message": {
        "id": "msg_01",
        "type": "message",
        "role": "assistant",
        "model": "claude-opus-5",
        "content": [],
        "stop_reason": null,
        "stop_sequence": null,
        "usage": {
            "input_tokens": 12,
            "cache_creation_input_tokens": 0,
            "cache_read_input_tokens": 0,
            "output_tokens": 1
        }
    }
}
```

**Raised**

```json
[
    {
        "op": "response.start"
    },
    {
        "op": "response.id",
        "id": "msg_01"
    },
    {
        "op": "llm.model",
        "model": "claude-opus-5"
    },
    {
        "op": "response.usage",
        "inputTokens": 12,
        "cacheReadTokens": 0,
        "cacheWriteTokens": 0,
        "outputTokens": 1
    }
]
```

**Lower**

```json
[
    {
        "op": "response.start"
    },
    {
        "op": "response.id",
        "id": "msg_01"
    },
    {
        "op": "llm.model",
        "model": "claude-opus-5"
    },
    {
        "op": "openai_responses.usage",
        "usage": {
            "input_tokens": 12,
            "input_tokens_details": {
                "cached_tokens": 0,
                "cache_write_tokens": 0
            },
            "output_tokens": 1,
            "output_tokens_details": {
                "reasoning_tokens": 0
            },
            "total_tokens": 13
        }
    }
]
```

**Out**

```json
[
    {
        "type": "response.created",
        "response": {
            "id": "msg_01",
            "object": "response",
            "status": "in_progress",
            "model": "claude-opus-5",
            "output": [],
            "usage": {
                "input_tokens": 12,
                "input_tokens_details": {
                    "cached_tokens": 0,
                    "cache_write_tokens": 0
                },
                "output_tokens": 1,
                "output_tokens_details": {
                    "reasoning_tokens": 0
                },
                "total_tokens": 13
            }
        }
    }
]
```

`response.start` marks the start of a streamed response. The response id, the answered model, and the initial token counts stay in `response.id`, `llm.model`, and `response.usage`.

## Example 2: Anthropic `message_start` lowered to Gemini's `streamGenerateContent` endpoint

An Anthropic Messages `message_start` stream event lowered to a Gemini stream chunk.

**In**

```json
{
    "type": "message_start",
    "message": {
        "id": "msg_01",
        "type": "message",
        "role": "assistant",
        "model": "claude-opus-5",
        "content": [],
        "stop_reason": null,
        "stop_sequence": null,
        "usage": {
            "input_tokens": 12,
            "cache_creation_input_tokens": 0,
            "cache_read_input_tokens": 0,
            "output_tokens": 1
        }
    }
}
```

**Raised**

```json
[
    {
        "op": "response.start"
    },
    {
        "op": "response.id",
        "id": "msg_01"
    },
    {
        "op": "llm.model",
        "model": "claude-opus-5"
    },
    {
        "op": "response.usage",
        "inputTokens": 12,
        "cacheReadTokens": 0,
        "cacheWriteTokens": 0,
        "outputTokens": 1
    }
]
```

**Lower**

```json
[
    {
        "op": "response.id",
        "id": "msg_01"
    },
    {
        "op": "llm.model",
        "model": "claude-opus-5"
    },
    {
        "op": "gemini.usage",
        "usage": {
            "promptTokenCount": 12,
            "cachedContentTokenCount": 0,
            "candidatesTokenCount": 1,
            "totalTokenCount": 13
        }
    }
]
```

**Out**

```json
[
    {
        "responseId": "msg_01",
        "model": "claude-opus-5",
        "usageMetadata": {
            "promptTokenCount": 12,
            "cachedContentTokenCount": 0,
            "candidatesTokenCount": 1,
            "totalTokenCount": 13
        }
    }
]
```

Gemini and OpenAI's Chat Completions endpoint have no separate response-start event. Their stream lowerings drop `response.start` with a warning and still write `response.id`, `llm.model`, and `response.usage`. OpenAI's Realtime endpoint lowers `response.start` to `response.created` and drops `llm.model` with a warning because `RealtimeResponse` has no `model` field.
