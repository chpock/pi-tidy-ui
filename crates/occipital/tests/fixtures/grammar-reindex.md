# Grammar reindex fixture

Outside code fences, `item.value` is ordinary Markdown text.

```typescript
interface Box { value: number }
const read = (item: Box) => item.value;
```

```python
def read(item):
    return item.value
```

```rust
struct Box { value: u32 }
fn read(item: &Box) -> u32 { item.value }
```
