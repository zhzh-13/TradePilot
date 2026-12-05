"use client";

import { useEffect, useState } from "react";
import { LogIn, LogOut, UserRound } from "lucide-react";
import type { ZhihuProfile } from "@/lib/zhihu-auth";
import styles from "./zhihu-login-control.module.css";

const messages: Readonly<Record<string, string>> = {
  state: "未能验证知乎授权，请重新发起登录。",
  cancelled: "知乎授权未完成。",
  unavailable: "暂时无法获取知乎身份，请稍后重试。",
};

export function ZhihuLoginControl() {
  const [enabled, setEnabled] = useState(false);
  const [user, setUser] = useState<ZhihuProfile | null>(null);
  const [message, setMessage] = useState("");
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    const url = new URL(window.location.href);
    const issue = url.searchParams.get("zhihu_login");
    if (issue) {
      setMessage(Object.hasOwn(messages, issue) ? messages[issue] : "");
      url.searchParams.delete("zhihu_login");
      window.history.replaceState(null, "", url);
    }

    const controller = new AbortController();
    fetch("/api/auth/me", { signal: controller.signal, cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((status: { enabled: boolean; user: ZhihuProfile | null } | null) => {
        setEnabled(status?.enabled === true);
        setUser(status?.user ?? null);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  async function signOut() {
    setSigningOut(true);
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error("Logout failed");
      setUser(null);
      setMessage("");
    } catch {
      setMessage("退出失败，请重试。");
    } finally {
      setSigningOut(false);
    }
  }

  if (!enabled && !message) return null;

  return (
    <div className={styles.control}>
      {enabled && (user ? (
        <>
          <span className={styles.identity} title={user.name}>
            {user.avatarUrl
              ? <img src={user.avatarUrl} alt="" width={20} height={20} referrerPolicy="no-referrer" />
              : <UserRound size={16} aria-hidden="true" />}
            <span>{user.name}</span>
          </span>
          <button
            className={styles.trigger}
            type="button"
            aria-label="退出登录"
            title="退出登录"
            disabled={signingOut}
            onClick={signOut}
          >
            <LogOut size={14} aria-hidden="true" />
          </button>
        </>
      ) : (
        <button className={styles.trigger} type="button" aria-label="知乎登录" title="知乎登录"
          onClick={() => {
            const { pathname, search, hash } = window.location;
            const params = new URLSearchParams({ returnTo: pathname + search + hash });
            window.location.assign("/api/auth/zhihu/start?" + params.toString());
          }}>
          <LogIn size={14} aria-hidden="true" /><span>知乎登录</span>
        </button>
      ))}
      {message && <span className={styles.message} role="status">{message}</span>}
    </div>
  );
}
