import { describe, expect, it } from "vitest";
import { detectGraphQL, isSse, parseSse } from "./protocols";

describe("detectGraphQL", () => {
  it("detects a named mutation from a JSON body", () => {
    const info = detectGraphQL(
      "POST",
      "https://h/graphql",
      { "content-type": "application/json" },
      JSON.stringify({
        query: "mutation CreateUser($n:String){createUser(name:$n){id}}",
        operationName: "CreateUser"
      })
    );
    expect(info.isGraphQL).toBe(true);
    expect(info.operationType).toBe("mutation");
    expect(info.operationName).toBe("CreateUser");
  });

  it("infers operation type from the query when operationName is absent", () => {
    const info = detectGraphQL(
      "POST",
      "https://h/api",
      {},
      JSON.stringify({ query: "query Me { me { id } }" })
    );
    expect(info.isGraphQL).toBe(true);
    expect(info.operationType).toBe("query");
    expect(info.operationName).toBe("Me");
  });

  it("treats a shorthand {…} query as a query", () => {
    const info = detectGraphQL("POST", "https://h/graphql", {}, JSON.stringify({ query: "{ ping }" }));
    expect(info.operationType).toBe("query");
  });

  it("handles batched operations (array body)", () => {
    const info = detectGraphQL(
      "POST",
      "https://h/graphql",
      {},
      JSON.stringify([{ query: "query A { a }" }, { query: "query B { b }" }])
    );
    expect(info.isGraphQL).toBe(true);
    expect(info.operationName).toBe("A");
  });

  it("is not GraphQL for a plain GET or non-GraphQL POST", () => {
    expect(detectGraphQL("GET", "https://h/users", {}, "").isGraphQL).toBe(false);
    expect(detectGraphQL("POST", "https://h/users", {}, '{"name":"x"}').isGraphQL).toBe(false);
  });

  it("flags a /graphql endpoint even with an unparseable body", () => {
    expect(detectGraphQL("POST", "https://h/graphql", {}, "not json").isGraphQL).toBe(true);
  });
});

describe("parseSse / isSse", () => {
  it("recognises the event-stream mime", () => {
    expect(isSse("text/event-stream")).toBe(true);
    expect(isSse("application/json")).toBe(false);
  });

  it("parses multiple events with event/data/id fields", () => {
    const body = "event: ping\ndata: hello\n\ndata: line1\ndata: line2\nid: 7\n\n";
    const events = parseSse(body);
    expect(events).toHaveLength(2);
    expect(events[0]).toEqual({ event: "ping", data: "hello" });
    expect(events[1]).toEqual({ id: "7", data: "line1\nline2" });
  });

  it("ignores comment lines and blank input", () => {
    expect(parseSse(": keepalive\n\n")).toHaveLength(0);
    expect(parseSse("")).toHaveLength(0);
  });
});
