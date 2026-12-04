import { createSharedComposable, useIntervalFn } from "@vueuse/core";
import { defineComponent, h, ref } from "vue";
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

export function openedAgo(openedAt: number, now: number) {
  const minutes = Math.max(0, Math.floor((now - openedAt) / 60_000));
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
  name: "PullOpenedAt",
  props: { openedAt: Number },
  setup(props) {
    const now = clock();
    const profile = useWorkspaceProfile();
    return () => {
      if (props.openedAt === undefined) return null;
      const label =
        profile.settings.pullOpenedFormat === "relative"
          ? openedAgo(props.openedAt, now.value)
          : dateTime.format(props.openedAt);
      return h(
        "time",
        { datetime: new Date(props.openedAt).toISOString() },
        `Opened ${label}`,
      );
    };
  },
});
