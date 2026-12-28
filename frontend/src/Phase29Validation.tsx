import { useState } from "react";
import evidence from "../../data/phase29-validation.json";
import phl from "../../data/hourly-history/philadelphia-validation.json";

type LiveLocation = {name:string; state:string; through?:string; provider_latest_date?:string; reason?:string; failure_stage?:string; promotion_review?:{state:string;complete_days:number;required_days:number;blocks?:{first:string;last:string;model_mae:number;baseline_mae:number;gain_pct:number|null}[]}};
export default function Phase29Validation() {
  const a=evidence.public_audit, la=evidence.los_angeles;
  const [live,setLive]=useState<Record<string,LiveLocation>|null>(null);
  const [status,setStatus]=useState("");
  async function read() {
    setStatus("Loading saved evidence…");
    try {
      const response=await fetch("/api/hourly/global-hourly",{cache:"no-store",signal:AbortSignal.timeout(25000)});
      if(!response.ok)throw Error(`HTTP ${response.status}`);
      const data=await response.json();
      if(!data.locations)throw Error("No location records");
      setLive(data.locations);setStatus("Saved evidence loaded.");
    } catch(e){setStatus("Read failed; no new result. "+(e instanceof Error?e.message:"Unavailable"));}
  }
  return <section id="prospective-audit" className="monitor-card">
    <div className="monitor-heading"><div><h2>Forecast evidence and model promotion</h2><p>Matched published observations, not simulated outcomes.</p></div></div>
    <h3>Production audit snapshot</h3>
    <p className="monitor-meta">Captured {new Date(a.as_of).toISOString()} · historical diagnostic, not a live status.</p>
    <p>Chicago: {a.chicago.issued_hours} issued hours, {a.chicago.published_comparisons} published comparisons. Last reported local hour: {a.chicago.last_reported_hour}.</p>
    <p>San Francisco: {a.san_francisco.published_comparisons} matched pilot hours. Calendar MAE {a.san_francisco.recomputed_mae?.calendar.toFixed(2)??"—"}; dispatch model MAE {a.san_francisco.recomputed_mae?.with_dispatch.toFixed(2)??"—"}. Public comparison arithmetic only; full immutable issue payloads not publicly available.</p>
    <h3>Citywide prospective gate</h3>
    <p>Require 28 complete paired days for the same model, two separate 14-day blocks, and at least 5% lower MAE in each. Eligibility is for human review only.</p>
    <button className="monitor-button" onClick={read} disabled={status.startsWith("Loading")}>Read latest saved model evidence</button>
    <p aria-live="polite" className="monitor-meta">{status}</p>
    <div style={{overflowX:"auto"}} tabIndex={0} aria-label="City model evidence">
      <table style={{width:"100%",textAlign:"left",fontSize:13}}><thead><tr><th>City</th><th>Provider through</th><th>Complete paired days</th><th>Review state</th></tr></thead>
        <tbody>{live?Object.entries(live).map(([key,l])=><tr key={key}><th scope="row">{l.name}</th><td>{l.provider_latest_date??l.through??"—"}</td><td>{l.promotion_review?.complete_days??"—"}</td><td>{(l.failure_stage??l.promotion_review?.state??l.state).replaceAll("_"," ")}{l.failure_stage&&l.reason?<div className="monitor-meta">{l.reason}</div>:null}</td></tr>):Object.entries(a.cities).map(([key,l])=><tr key={key}><th scope="row">{key}</th><td>{l.through??"—"}</td><td>{l.strict_review.complete_days}</td><td>{l.state!=="forecast_available"?l.state.replaceAll("_"," "):l.strict_review.state.replaceAll("_"," ")}</td></tr>)}</tbody>
      </table>
    </div>
    <h3>Los Angeles historical expansion</h3>
    <p>{la.reported_rows.toLocaleString()} official provider records · {la.observed_hour_bins.toLocaleString()} observed hourly bins · {la.years[0]}–{la.years.at(-1)}. <a href={la.source_url} target="_blank" rel="noreferrer">Official LAPD source</a>.</p>
    <p>Chosen using 2022 only; compare independent 2023 and 2024 holdouts. Lower MAE is better.</p>
    <div style={{overflowX:"auto"}} tabIndex={0} aria-label="Los Angeles historical error">
      <table style={{width:"100%",textAlign:"left",fontSize:13}}><thead><tr><th>Training history</th><th>2022</th><th>2023 holdout</th><th>2024 holdout</th></tr></thead><tbody>
      {(["180d","365d","730d"] as const).map(k=><tr key={k}><th scope="row">{k}{k===la.selected?" · selected":""}</th><td>{la.mae["2022"][k].toFixed(2)}</td><td>{la.mae["2023"][k].toFixed(2)}</td><td>{la.mae["2024"][k].toFixed(2)}</td></tr>)}
      </tbody></table>
    </div>
    <h3>Philadelphia historical expansion</h3>
    <p>{phl.reported_rows.toLocaleString()} official police records · {phl.observed_hour_bins.toLocaleString()} observed hourly bins · 2020–2025. <a href={phl.source_url} target="_blank" rel="noreferrer">City source</a>.</p>
    <p>Dispatch time, not offence occurrence. History selected on 2022, tested on 2023–2025 with a simulated 21-day reporting delay.</p>
    <div style={{overflowX:"auto"}} tabIndex={0} aria-label="Philadelphia historical error">
      <table style={{width:"100%",textAlign:"left",fontSize:13}}><thead><tr><th>Training history</th><th>2022</th><th>2023</th><th>2024</th><th>2025</th></tr></thead><tbody>
      {(["180d","365d","730d"] as const).map(k=><tr key={k}><th scope="row">{k}{k===phl.selected?" · selected":""}</th>{(["2022","2023","2024","2025"] as const).map(y=><td key={y}>{phl.mae[y][k].toFixed(2)}</td>)}</tr>)}
      </tbody></table>
    </div>
    <p className="monitor-warning">Philadelphia is historical only. Legacy LAPD data was frozen after the reporting-system transition. This archive is not live coverage. No model is promoted automatically, and no exact incident time or street location is inferred.</p>
  </section>;
}
