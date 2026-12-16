import { computed, onMounted, onUnmounted, ref } from "vue";

type DrawerPlacement = "top" | "right" | "bottom" | "left";

const MOBILE_DRAWER_QUERY = "(max-width: 640px)";

export function useResponsiveDrawer(desktopWidth: number, mobileHeight = "86vh") {
  const isMobileDrawer = ref(false);
  let mediaQuery: MediaQueryList | null = null;

  function updateDrawerMode() {
    isMobileDrawer.value = mediaQuery?.matches ?? false;
  }

  onMounted(() => {
    mediaQuery = window.matchMedia(MOBILE_DRAWER_QUERY);
    updateDrawerMode();
    mediaQuery.addEventListener("change", updateDrawerMode);
  });

  onUnmounted(() => {
    mediaQuery?.removeEventListener("change", updateDrawerMode);
  });

  const drawerPlacement = computed<DrawerPlacement>(() =>
    isMobileDrawer.value ? "bottom" : "right"
  );

  const drawerWidth = computed(() => (isMobileDrawer.value ? "100%" : desktopWidth));
  const drawerHeight = computed(() => (isMobileDrawer.value ? mobileHeight : undefined));

  return {
    drawerHeight,
    drawerPlacement,
    drawerWidth,
    isMobileDrawer,
  };
}
