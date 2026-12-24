import { PassportApp } from "@/components/passport-app";
import { demoHotels } from "@/lib/demo-data";
import type { HotelOption } from "@/lib/passport-types";
import { hasSupabaseEnv } from "@/utils/supabase/config";
import { createClient } from "@/utils/supabase/server";

export const dynamic = "force-dynamic";

export default async function Page() {
  if (!hasSupabaseEnv) {
    return (
      <PassportApp
        demoMode
        currentUser="演示管理员"
        availableHotels={demoHotels}
        cloudConfigured={false}
      />
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return (
      <PassportApp
        demoMode
        currentUser="本机用户"
        availableHotels={demoHotels}
        cloudConfigured={false}
      />
    );
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("email,is_admin")
    .eq("id", user.id)
    .maybeSingle();

  let hotelRows: Array<{ id: number; name: string }> = [];
  if (profile?.is_admin) {
    const { data } = await supabase.from("hotels").select("id,name").order("id");
    hotelRows = data ?? [];
  } else {
    const { data: links } = await supabase.from("user_hotels").select("hotel_id").eq("user_id", user.id);
    const ids = links?.map((row) => row.hotel_id) ?? [];
    if (ids.length) {
      const { data } = await supabase.from("hotels").select("id,name").in("id", ids).order("id");
      hotelRows = data ?? [];
    }
  }

  if (!hotelRows.length) {
    return (
      <main className="access-denied">
        <div>
          <p>权限未配置</p>
          <h1>当前账号还没有关联酒店</h1>
          <span>请让管理员在库房系统的用户酒店权限中添加后重新登录。</span>
        </div>
      </main>
    );
  }

  const colors = ["#d96c4b", "#267a73", "#c38b2d"];
  const availableHotels: HotelOption[] = hotelRows.map((hotel, index) => ({
    id: hotel.id,
    name: hotel.name,
    shortName: hotel.name.replace(/（.*?）/g, "").replace("北京", ""),
    color: colors[index % colors.length],
  }));

  return (
    <PassportApp
      demoMode={false}
      currentUser={profile?.email?.split("@")[0] || user.email?.split("@")[0] || "酒店用户"}
      availableHotels={availableHotels}
      cloudConfigured
    />
  );
}
