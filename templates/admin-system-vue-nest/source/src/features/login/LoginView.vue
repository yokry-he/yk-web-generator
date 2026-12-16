<script setup lang="ts">
import SiteThemeSelect from "../../components/SiteThemeSelect.vue";
const siteTitle = document.title.includes("$"+"M{") ? "运营管理后台" : document.title;
import { computed, onBeforeUnmount, reactive, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  NAlert,
  NButton,
  NDrawer,
  NDrawerContent,
  NForm,
  NFormItem,
  NInput,
  NInputGroup,
  NTabPane,
  NTabs,
  useMessage,
} from "naive-ui";
import loginBrandLogo from "../../assets/admin-bloom-logo.svg";
import LoginBitsBackground from "../../components/LoginBitsBackground.vue";
import LoginCommandCenter from "../../components/LoginCommandCenter.vue";
import { useResponsiveDrawer } from "../../components/useResponsiveDrawer";
import { login, loginWithSmsCode, sendSmsCode } from "../../services/adminApiService";
import { setAuthSession } from "../../services/authSession";

const router = useRouter();
const route = useRoute();
const message = useMessage();

const loading = ref(false);
const sendingCode = ref(false);
const errorMessage = ref("");
const activeLoginMode = ref<"password" | "sms">("password");
const smsCodeTip = ref("");
const codeCountdown = ref(0);
const selectedDemoEmail = ref("admin@example.com");
const showLoginGuide = ref(false);
const { drawerHeight, drawerPlacement, drawerWidth } = useResponsiveDrawer(430, "88vh");
let codeTimer: ReturnType<typeof window.setInterval> | undefined;

const demoAccounts = [
  {
    role: "系统所有者",
    name: "林夏",
    email: "admin@example.com",
    phone: "13800000000",
    password: "AdminBloom@2026",
    note: "完整权限，适合查看全部功能",
  },
  {
    role: "系统管理员",
    name: "系统管理员",
    email: "sysadmin@example.com",
    phone: "13800000004",
    password: "AdminBloom@2026",
    note: "全系统权限，适合后台配置、组织架构和角色管理",
  },
  {
    role: "运营管理员",
    name: "唐宁",
    email: "operator@example.com",
    phone: "13800000001",
    password: "AdminBloom@2026",
    note: "订单、客户、审核和报表权限",
  },
  {
    role: "审计员",
    name: "许明",
    email: "auditor@example.com",
    phone: "13800000002",
    password: "AdminBloom@2026",
    note: "审计和报表权限",
  },
  {
    role: "只读观察员",
    name: "周澄",
    email: "readonly@example.com",
    phone: "13800000003",
    password: "AdminBloom@2026",
    note: "仅报表查看权限",
  },
];

const passwordForm = reactive({
  account: "admin@example.com",
  password: "AdminBloom@2026",
});

const smsForm = reactive({
  phone: "13800000000",
  code: "",
});

const redirectPath = computed(() => String(route.query.redirect || "/dashboard"));
const codeButtonText = computed(() =>
  codeCountdown.value > 0 ? `${codeCountdown.value}s 后重试` : "获取验证码"
);
const currentDemoAccount = computed(() =>
  demoAccounts.find((account) => account.email === selectedDemoEmail.value) ?? demoAccounts[0]
);

onBeforeUnmount(() => {
  clearCodeTimer();
});

async function submitPasswordLogin() {
  errorMessage.value = "";
  loading.value = true;

  try {
    const payload = await login(passwordForm.account.trim(), passwordForm.password);
    setAuthSession(payload);
    message.success("登录成功，正在进入工作台");
    await router.replace(redirectPath.value);
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : "登录失败";
  } finally {
    loading.value = false;
  }
}

async function requestSmsCode() {
  errorMessage.value = "";
  smsCodeTip.value = "";
  if (codeCountdown.value > 0) return;
  sendingCode.value = true;

  try {
    const payload = await sendSmsCode(smsForm.phone);
    smsForm.code = payload.demoCode;
    smsCodeTip.value = `演示验证码 ${payload.demoCode}，${Math.floor(payload.expiresInSeconds / 60)} 分钟内有效。`;
    startCodeCountdown(Math.min(payload.expiresInSeconds, 60));
    message.success("验证码已发送");
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : "验证码发送失败";
  } finally {
    sendingCode.value = false;
  }
}

async function submitSmsLogin() {
  errorMessage.value = "";
  loading.value = true;

  try {
    const payload = await loginWithSmsCode(smsForm.phone, smsForm.code);
    setAuthSession(payload);
    message.success("登录成功，正在进入工作台");
    await router.replace(redirectPath.value);
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : "登录失败";
  } finally {
    loading.value = false;
  }
}

function selectDemoAccount(account: (typeof demoAccounts)[number]) {
  selectedDemoEmail.value = account.email;
  passwordForm.account = account.email;
  passwordForm.password = account.password;
  smsForm.phone = account.phone;
  smsForm.code = "";
  smsCodeTip.value = "";
  showLoginGuide.value = false;
}

function startCodeCountdown(seconds: number) {
  clearCodeTimer();
  codeCountdown.value = seconds;
  codeTimer = window.setInterval(() => {
    codeCountdown.value -= 1;
    if (codeCountdown.value <= 0) clearCodeTimer();
  }, 1000);
}

function clearCodeTimer() {
  if (codeTimer) {
    window.clearInterval(codeTimer);
    codeTimer = undefined;
  }
  if (codeCountdown.value < 0) codeCountdown.value = 0;
}
</script>

<template>
  <main class="login-page">
    <LoginBitsBackground />
    <header class="login-masthead" aria-label="系统标识">
      <img class="login-brand-logo" :src="loginBrandLogo" alt="Admin Bloom 运营管理套件" />
      <h1 class="login-masthead__title">{{ siteTitle }}</h1>
      <SiteThemeSelect />
    </header>

    <LoginCommandCenter />

    <section class="login-panel" aria-label="登录表单">
      <div class="login-panel__header">
        <span class="login-panel__header-copy">
          <h2>安全登录</h2>
          <p>默认演示账号已预填，也可以切换为手机号验证码登录。</p>
        </span>
        <NButton
          class="login-guide-trigger"
          circle
          quaternary
          aria-label="查看登录角色和演示说明"
          title="查看登录角色和演示说明"
          @click="showLoginGuide = true"
        >
          i
        </NButton>
      </div>

      <NButton class="login-current-role" secondary @click="showLoginGuide = true">
        <span class="login-current-role__copy">
          <small class="login-current-role__label">当前演示角色</small>
          <strong class="login-current-role__name">
            {{ currentDemoAccount.role }} · {{ currentDemoAccount.name }}
          </strong>
        </span>
        <span class="login-current-role__action">切换</span>
      </NButton>

      <NAlert v-if="errorMessage" type="error" :bordered="false">
        {{ errorMessage }}
      </NAlert>

      <NTabs v-model:value="activeLoginMode" class="login-tabs" type="segment">
        <NTabPane name="password" tab="密码登录">
          <NForm
            class="login-form"
            :model="passwordForm"
            label-placement="top"
            @submit.prevent="submitPasswordLogin"
          >
            <NFormItem label="账号或手机号">
              <NInput
                v-model:value="passwordForm.account"
                placeholder="请输入邮箱账号或手机号"
                clearable
              />
            </NFormItem>
            <NFormItem label="密码">
              <NInput
                v-model:value="passwordForm.password"
                type="password"
                placeholder="请输入密码"
                show-password-on="click"
              />
            </NFormItem>
            <NButton
              class="login-submit"
              type="primary"
              block
              attr-type="submit"
              :loading="loading"
            >
              登录后台
            </NButton>
          </NForm>
        </NTabPane>

        <NTabPane name="sms" tab="验证码登录">
          <NForm
            class="login-form"
            :model="smsForm"
            label-placement="top"
            @submit.prevent="submitSmsLogin"
          >
            <NFormItem label="手机号">
              <NInput v-model:value="smsForm.phone" placeholder="请输入手机号" clearable />
            </NFormItem>
            <NFormItem label="验证码">
              <NInputGroup class="login-code-group">
                <NInput v-model:value="smsForm.code" placeholder="请输入验证码" />
                <NButton
                  class="login-code-button"
                  secondary
                  :loading="sendingCode"
                  :disabled="codeCountdown > 0"
                  @click="requestSmsCode"
                >
                  {{ codeButtonText }}
                </NButton>
              </NInputGroup>
            </NFormItem>
            <NAlert v-if="smsCodeTip" type="success" :bordered="false">
              {{ smsCodeTip }}
            </NAlert>
            <NButton
              class="login-submit"
              type="primary"
              block
              attr-type="submit"
              :loading="loading"
            >
              验证并登录
            </NButton>
          </NForm>
        </NTabPane>
      </NTabs>

      <NDrawer
        v-model:show="showLoginGuide"
        class="app-drawer app-drawer--business login-guide-drawer"
        :placement="drawerPlacement"
        :width="drawerWidth"
        :height="drawerHeight"
      >
        <NDrawerContent title="登录角色与演示说明" closable :native-scrollbar="false">
          <div class="login-guide-stack">
            <section class="login-guide-section">
              <h3>演示角色</h3>
              <p>点击角色后会自动填充账号、密码和手机号，便于快速切换不同权限视角。</p>
              <div class="login-guide-roles" aria-label="选择演示身份">
                <NButton
                  v-for="account in demoAccounts"
                  :key="account.email"
                  class="login-guide-role"
                  :class="{ 'login-guide-role--active': selectedDemoEmail === account.email }"
                  secondary
                  @click="selectDemoAccount(account)"
                >
                  <span class="login-guide-role__content">
                    <span class="login-guide-role__top">
                      <strong class="login-guide-role__title">{{ account.role }}</strong>
                      <span
                        v-if="selectedDemoEmail === account.email"
                        class="login-guide-role__current"
                      >
                        当前使用
                      </span>
                    </span>
                    <small class="login-guide-role__note">{{ account.name }} · {{ account.note }}</small>
                    <small class="login-guide-role__account">{{ account.email }} · {{ account.phone }}</small>
                  </span>
                </NButton>
              </div>
            </section>

            <section class="login-guide-section">
              <h3>登录提示</h3>
              <div class="login-guide-facts">
                <article>
                  <span class="login-guide-fact__label">演示密码</span>
                  <strong class="login-guide-fact__value">AdminBloom@2026</strong>
                </article>
                <article>
                  <span class="login-guide-fact__label">短信验证码</span>
                  <strong class="login-guide-fact__value">246810</strong>
                </article>
                <article>
                  <span class="login-guide-fact__label">数据写入</span>
                  <strong class="login-guide-fact__value">MySQL 登录审计</strong>
                </article>
              </div>
            </section>
          </div>
        </NDrawerContent>
      </NDrawer>
    </section>
  </main>
</template>
