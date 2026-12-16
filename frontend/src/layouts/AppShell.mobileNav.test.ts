// @vitest-environment happy-dom
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { useWorkspaceContext } = vi.hoisted(() => ({
  useWorkspaceContext: vi.fn(),
}));
vi.mock("../features/workspace/workspaceContext", () => ({
  useWorkspaceContext,
}));

import AppShell from "./AppShell.vue";

const SidebarStub = defineComponent({
  name: "AppSidebar",
  template:
    '<aside class="sidebar"><button class="mobile-nav-button" type="button">close</button></aside>',
});

const TopbarStub = defineComponent({
  name: "AppTopbar",
  emits: ["toggle-mobile-nav"],
  template:
    '<button class="topbar-nav-button" type="button" @click="$emit(\'toggle-mobile-nav\')">menu</button>',
});

type MediaChangeHandler = (event: { matches: boolean }) => void;

function mockDesktopMedia() {
  const listeners = new Set<MediaChangeHandler>();
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addEventListener: (_type: string, handler: MediaChangeHandler) =>
      listeners.add(handler),
    removeEventListener: (_type: string, handler: MediaChangeHandler) =>
      listeners.delete(handler),
  })) as unknown as typeof window.matchMedia;
  return {
    triggerDesktop() {
      for (const handler of [...listeners]) handler({ matches: true });
    },
  };
}

function mountShell() {
  useWorkspaceContext.mockReturnValue({
    route: { fullPath: "/projects" },
    activeTheme: ref("sky"),
    t: (key: string) => key,
  });
  return mount(AppShell, {
    attachTo: document.body,
    global: {
      stubs: {
        AppSidebar: SidebarStub,
        AppTopbar: TopbarStub,
        AppContent: true,
        AppFooter: true,
      },
    },
  });
}

describe("app shell mobile navigation drawer", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    useWorkspaceContext.mockReset();
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("opens the drawer, traps interaction behind a scrim and moves focus inside", async () => {
    mockDesktopMedia();
    const wrapper = mountShell();
    expect(wrapper.find(".sidebar-scrim").exists()).toBe(false);

    await wrapper.get(".topbar-nav-button").trigger("click");
    await flushPromises();

    expect(wrapper.classes()).toContain("is-mobile-nav-open");
    expect(wrapper.find(".sidebar-scrim").exists()).toBe(true);
    expect(wrapper.find(".workspace").attributes("inert")).toBe("");
    expect(document.activeElement).toBe(
      wrapper.find(".sidebar .mobile-nav-button").element,
    );
    wrapper.unmount();
  });

  it("closes via the scrim and returns focus to the topbar button", async () => {
    mockDesktopMedia();
    const wrapper = mountShell();
    await wrapper.get(".topbar-nav-button").trigger("click");
    await flushPromises();

    await wrapper.get(".sidebar-scrim").trigger("click");
    await flushPromises();

    expect(wrapper.classes()).not.toContain("is-mobile-nav-open");
    expect(wrapper.find(".sidebar-scrim").exists()).toBe(false);
    expect(wrapper.find(".workspace").attributes("inert")).toBeUndefined();
    expect(document.activeElement).toBe(
      wrapper.find(".topbar-nav-button").element,
    );
    wrapper.unmount();
  });

  it("closes on Escape", async () => {
    mockDesktopMedia();
    const wrapper = mountShell();
    await wrapper.get(".topbar-nav-button").trigger("click");
    await flushPromises();

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await flushPromises();

    expect(wrapper.classes()).not.toContain("is-mobile-nav-open");
    wrapper.unmount();
  });

  it("closes automatically when the viewport grows back to the desktop breakpoint", async () => {
    const media = mockDesktopMedia();
    const wrapper = mountShell();
    await wrapper.get(".topbar-nav-button").trigger("click");
    await flushPromises();
    expect(wrapper.classes()).toContain("is-mobile-nav-open");

    media.triggerDesktop();
    await flushPromises();

    expect(wrapper.classes()).not.toContain("is-mobile-nav-open");
    expect(wrapper.find(".workspace").attributes("inert")).toBeUndefined();
    wrapper.unmount();
  });
});
