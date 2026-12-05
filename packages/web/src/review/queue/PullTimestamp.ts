import { createSharedComposable, useIntervalFn } from "@vueuse/core";
import type { PullSummary } from "@workspace/core/repositories";
import { defineComponent, h, type PropType, ref } from "vue";
import { useWorkspaceProfile } from "../../preferences/workspace-profile";

const clock = createSharedComposable(() => {
  const now = ref(Date.now());
  useIntervalFn(() => {
    now.value = Date.now();
  }, 60_000);
  return now;
});
const dateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

export function timeAgo(timestamp: number, now: number) {
  const minutes = Math.max(0, Math.floor((now - timestamp) / 60_000));
  if (minutes < 60) {
    const upperBound = (Math.floor(minutes / 10) + 1) * 10;
    return `less than ${upperBound} minutes ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

export default defineComponent({
  name: "PullTimestamp",
  props: {
    placeholder: Boolean,
    pull: {
      type: Object as PropType<
        Pick<PullSummary, "openedAt" | "updatedAt" | "headCommittedAt">
      >,
      required: true,
    },
  },
  setup(props) {
    const now = clock();
    const profile = useWorkspaceProfile();
    return () => {
      const updated = profile.settings.pullTimestamp === "updated";
      const { openedAt, updatedAt, headCommittedAt } = props.pull;
      const timestamp = updated ? (updatedAt ?? headCommittedAt) : openedAt;
      if (timestamp === undefined)
        return props.placeholder
          ? h("span", { "aria-hidden": "true" }, "—")
          : null;
      const label =
        profile.settings.pullOpenedFormat === "relative"
          ? timeAgo(timestamp, now.value)
          : dateTime.format(timestamp);
      return h(
        "time",
        { datetime: new Date(timestamp).toISOString() },
        `${!updated ? "Opened" : updatedAt !== undefined ? "Updated" : "Latest commit"} ${label}`,
      );
    };
  },
});
