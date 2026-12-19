# response.text_start

```ts
{
    op: "response.text_start";
    index: number | null;
}
```

## Example 1: Anthropic `content_block_start` round-trip

An Anthropic Messages text `content_block_start` event lowered back to Anthropic's Messages API.

**In**

```json
{
    "type": "content_block_start",
    "index": 0,
    "content_block": {
        "type": "text",
        "text": ""
    }
}
```

**Raised**

```json
[
    {
        "op": "response.text_start",
        "index": 0
    }
]
```

**Lower**

```json
[
    {
        "op": "anthropic_messages.stream_event",
        "event": {
            "type": "content_block_start",
            "index": 0,
            "content_block": {
                "type": "text",
                "text": ""
            }
        },
        "appliesTo": "response"
    }
]
```

**Out**

```json
[
    {
        "type": "content_block_start",
        "index": 0,
        "content_block": {
            "type": "text",
            "text": ""
        }
    }
]
```

Anthropic requires a numeric `index` on `content_block_start`. Lowering a `response.text_start` op without `index` throws a `LintError`.

## Example 2: Anthropic `content_block_start` lowered to OpenAI's Realtime API

An Anthropic Messages text `content_block_start` event lowered to an OpenAI Realtime `response.content_part.added` event.

**In**

```json
{
    "type": "content_block_start",
    "index": 0,
    "content_block": {
        "type": "text",
        "text": ""
    }
}
```

**Raised**

```json
[
    {
        "op": "response.text_start",
        "index": 0
    }
]
```

**Lower**

```json
[
    {
        "op": "response.text_start",
        "index": 0
    }
]
```

**Out**

```json
[
    {
        "type": "response.content_part.added",
        "output_index": 0,
        "content_index": 0,
        "part": {
            "type": "text",
            "text": ""
        }
    }
]
```

OpenAI's Responses endpoint lowers `response.text_start` to `response.content_part.added` with `part.type: "output_text"`, `part.annotations: []`, and a generated `item_id`. OpenAI's Chat Completions endpoint and Gemini drop `response.text_start` with a warning because neither stream has a text-block-start event.
