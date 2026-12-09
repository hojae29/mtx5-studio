// 프리셋은 필요할 때만 불러오므로, 번호나 페이지를 바꿀 때 불러오지 않은 프리셋이 어긋날 수 있다.
import { showsPreset } from "@/lib/describe"
import { ask, loadList, pageCount, store } from "@/lib/editor"
import { T } from "@/lib/mtx5.js"

/** 프리셋을 쓰는데 불러오지 않은 것이 있으면 함께 바꿀지 묻는다. 그만두면 false. */
export async function readyPresets(text: string, only: string) {
  const missing = () => Array.from({ length: 871 }, (_, i) => i).some((i) => !store.has(T.PRESET, i))
  if (!showsPreset(pageCount()) || !missing()) return true
  const answer = await ask("프리셋도 함께 변경할까요?", text, [
    { label: only, value: "only" },
    { label: "프리셋을 불러와 함께 변경", value: "all" },
  ])
  if (answer === "all") await loadList("preset", 1, 870)
  return answer === "only" || (answer === "all" && !missing())
}
