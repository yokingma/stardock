import { Label } from "./components/ui/Label.js";
import { useEffect, useState, type FormEvent } from "react";
import type { Repository } from "@gh-stars/core";
import { getErrorMessage, writeRequest } from "./api.js";
import { Button } from "./components/ui/button.js";
import { Input } from "./components/ui/input.js";
import { Textarea } from "./components/ui/textarea.js";

export function PersonalEditor({
  repository,
  session,
  onSaved,
}: {
  repository: Repository;
  session: string;
  onSaved: () => void;
}) {
  const [note, setNote] = useState(repository.personal.note);
  const [tags, setTags] = useState(repository.personal.tags.join(", "));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!dirty) {
      setNote(repository.personal.note);
      setTags(repository.personal.tags.join(", "));
    }
  }, [repository.personal.note, repository.personal.tags.join("\0")]);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    try {
      const result = await writeRequest<{
        repository: Repository;
        exportError: string | null;
      }>(
        `/api/repositories/${encodeURIComponent(repository.id)}/personal`,
        session,
        {
          note,
          tags: tags
            .split(/[,，]/)
            .map((tag) => tag.trim())
            .filter(Boolean),
        },
        "PUT",
      );
      setDirty(false);
      setMessage(
        result.exportError
          ? `备注已保存，${result.exportError}`
          : "已保存到本机",
      );
      onSaved();
    } catch (cause) {
      setMessage(getErrorMessage(cause));
    } finally {
      setSaving(false);
    }
  };
  return (
    <form
      className="space-y-3"
      action="/api/repositories"
      method="post"
      aria-labelledby="personal-heading"
      onSubmit={submit}
    >
      <h3 id="personal-heading" className="text-sm font-semibold text-foreground">个人资料</h3>
      <p className="text-xs leading-relaxed text-muted-foreground">仅保存在本机，个人备注默认不供 Agent 读取。</p>
      <Label className="block text-xs font-medium" htmlFor="note">个人备注</Label>
      <Textarea
        className="text-[16px]"
        id="note"
        name="note"
        rows={4}
        maxLength={20000}
        value={note}
        onChange={(event) => {
          setNote(event.target.value);
          setDirty(true);
        }}
      />
      <Label className="block text-xs font-medium" htmlFor="local-tags">本地标签</Label>
      <Input
        className="text-[16px]"
        id="local-tags"
        name="tags"
        value={tags}
        onChange={(event) => {
          setTags(event.target.value);
          setDirty(true);
        }}
        aria-describedby="tags-help"
      />
      <p id="tags-help" className="text-xs leading-relaxed text-muted-foreground">
        多个标签用逗号分隔
      </p>
      <Button type="submit" disabled={saving}>
        {saving ? "正在保存" : "保存备注和标签"}
      </Button>
      <p className="min-h-5 text-xs text-muted-foreground" role="status">
        {message}
        {dirty ? " · 有未保存修改" : ""}
      </p>
    </form>
  );
}
