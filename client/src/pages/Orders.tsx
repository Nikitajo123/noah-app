import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../api";
import StatusChip from "../components/StatusChip";
import { dayText, todayKey } from "../format";
import { EmptyState, Skeleton } from "../components/States";
import SearchBox, { matchesQuery } from "../components/SearchBox";
import DayPicker from "../components/DayPicker";
import type { WorkOrder } from "../types";

// Worker order list: one day at a time (Datum dela), grouped by gradbišče.
export default function Orders() {
  const today = todayKey();
  const [day, setDay] = useState(today);
  const [query, setQuery] = useState("");

  const { data, isLoading, error } = useQuery({
    queryKey: ["orders", "day", day],
    queryFn: () => api<WorkOrder[]>(`/work-orders?date=${day}`),
  });

  const found = (data ?? []).filter((o) =>
    matchesQuery(query, o.number, o.project.name, o.project.location, o.description)
  );
  const groups = new Map<string, { name: string; location: string; orders: WorkOrder[] }>();
  for (const o of found) {
    const g = groups.get(o.project.id) ?? { name: o.project.name, location: o.project.location, orders: [] };
    g.orders.push(o);
    groups.set(o.project.id, g);
  }

  const pick = (d: string) => {
    setDay(d);
    setQuery("");
  };

  return (
    <div className="pg orders">
      <header className="top">
        <h1>Moji nalogi</h1>
        <p>
          {day === today ? "Danes, " : ""}
          {dayText(day, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
        </p>
      </header>

      <DayPicker day={day} onSelect={pick} source="orders" labels={{ todo: "ima naloge", done: "ima naloge" }} />

      {data && data.length > 0 && (
        <SearchBox compact value={query} onChange={setQuery} placeholder="Išči po nalogih" label="Iskanje nalogov" />
      )}

      <div className="list">
        {isLoading && <Skeleton rows={2} />}
        {error && <p className="error" role="alert">{error.message}</p>}
        {data && data.length === 0 && <EmptyState>Za ta dan ni nalog.</EmptyState>}
        {data && data.length > 0 && found.length === 0 && <EmptyState>Ni zadetkov.</EmptyState>}
        {[...groups.entries()].map(([pid, g]) => (
          <section key={pid} className="group">
            <p className="group-title">
              <span className="gt-name">{g.name}</span>, {g.location}
            </p>
            {g.orders.map((o) => (
              <Link key={o.id} to={`/nalog/${o.id}`} className="card ocard" data-status={o.status}>
                <div className="card-top">
                  <span>{o.number}</span>
                  <StatusChip status={o.status} />
                </div>
                <h3>{o.description}</h3>
              </Link>
            ))}
          </section>
        ))}
      </div>

    </div>
  );
}
