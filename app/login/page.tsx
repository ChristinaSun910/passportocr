"use client";

import { useState } from "react";
import { ArrowRight, KeyRound, Mail, ScanLine } from "lucide-react";
import { useRouter } from "next/navigation";
import { createClient } from "@/utils/supabase/client";
import { hasSupabaseEnv } from "@/utils/supabase/config";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hasSupabaseEnv) {
      router.push("/");
      return;
    }

    setLoading(true);
    setError("");
    const supabase = createClient();
    const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
    setLoading(false);

    if (signInError) {
      setError("邮箱或密码不正确，请使用库房系统现有账号。");
      return;
    }
    router.replace("/");
    router.refresh();
  }

  return (
    <main className="login-page">
      <section className="login-brand">
        <div className="login-mark">
          <ScanLine size={25} />
          <span>雨禾酒店集团</span>
        </div>
        <div className="login-headline">
          <p>FRONT DESK · PASSPORT OCR</p>
          <h1>对准护照，<br />信息即刻成文字。</h1>
          <span>手机摄像头直接采集，三家酒店共用授权与文字档案。</span>
        </div>
        <div className="login-flow" aria-hidden="true">
          <div><b>01</b><span>拍摄资料页</span></div>
          <i />
          <div><b>02</b><span>本机识别文字</span></div>
          <i />
          <div><b>03</b><span>复核后归档</span></div>
        </div>
      </section>
      <section className="login-panel">
        <form className="login-card" onSubmit={submit}>
          <div className="login-icon"><ScanLine size={24} /></div>
          <p>护照扫描系统</p>
          <h2>登录工作台</h2>
          <span className="login-desc">使用与库房系统相同的酒店账号。</span>
          {!hasSupabaseEnv && (
            <div className="demo-alert">当前未配置 Supabase，点击登录进入演示模式。</div>
          )}
          <label>
            <span>邮箱</span>
            <div>
              <Mail size={17} />
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="name@company.com"
                autoComplete="email"
                required={hasSupabaseEnv}
              />
            </div>
          </label>
          <label>
            <span>密码</span>
            <div>
              <KeyRound size={17} />
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="请输入密码"
                autoComplete="current-password"
                required={hasSupabaseEnv}
              />
            </div>
          </label>
          {error && <p className="login-error">{error}</p>}
          <button type="submit" className="login-submit" disabled={loading}>
            {loading ? "登录中…" : "进入护照扫描"}
            <ArrowRight size={17} />
          </button>
          <button type="button" className="demo-link" onClick={() => router.push("/")}>
            先查看演示工作台
          </button>
        </form>
        <p className="login-footer">护照信息仅限授权前台人员使用</p>
      </section>
    </main>
  );
}
