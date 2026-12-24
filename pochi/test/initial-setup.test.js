import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cidrFromAddress,
  handleInitialSetup,
  ownInterfaces,
  runInitialSetup,
} from "../src/initial-setup.js";
import { MailSlot } from "../src/slot.js";

const OWN = [{ name: "eth0", address: "192.168.0.32", cidr: "192.168.0.0/24" }];

function fakeClient(existing = {}) {
  const calls = [];
  const reports = [];
  let nextId = 100;
  const client = {
    calls,
    reports,
    async fetchNetworks() {
      return existing.networks ?? [];
    },
    async fetchDevices() {
      return existing.devices ?? [];
    },
    async fetchServices() {
      return existing.services ?? [];
    },
    async createEntity(path, body) {
      calls.push({ method: "POST", path, body });
      nextId += 1;
      return { id: nextId, ...body, interfaces: [] };
    },
    async updateEntity(path, body) {
      calls.push({ method: "PUT", path, body });
      const id = Number(path.split("/").at(-1));
      return { id, ...body, interfaces: [] };
    },
    async postReport(report) {
      reports.push(report);
    },
  };
  return client;
}

const EVENT = {
  type: "initial-setup",
  requestId: "setup-test",
  projectId: 1,
  hostname: "192.168.0.32",
  port: 3001,
};

test("cidrFromAddress derives the network address", () => {
  assert.equal(cidrFromAddress("192.168.0.32", "255.255.255.0"), "192.168.0.0/24");
  assert.equal(cidrFromAddress("10.1.2.3", "255.255.0.0"), "10.1.0.0/16");
  assert.equal(cidrFromAddress("10.1.2.3", "255.0.255.0"), null);
  assert.equal(cidrFromAddress("bad", "255.255.255.0"), null);
});

test("ownInterfaces excludes loopback, docker bridges and veth", () => {
  const own = ownInterfaces(
    {
      lo: [{ family: "IPv4", internal: true, address: "127.0.0.1", netmask: "255.0.0.0" }],
      eth0: [{ family: "IPv4", internal: false, address: "192.168.0.32", netmask: "255.255.255.0" }],
      docker0: [{ family: "IPv4", internal: false, address: "172.17.0.1", netmask: "255.255.0.0" }],
      "br-10909f557284": [
        { family: "IPv4", internal: false, address: "172.28.0.1", netmask: "255.255.0.0" },
      ],
      veth1234abc: [{ family: "IPv4", internal: false, address: "172.18.0.2", netmask: "255.255.0.0" }],
      wg0: [{ family: "IPv4", internal: false, address: "10.8.0.1", netmask: "255.255.255.0" }],
    },
    "/nonexistent-sysfs",
  );
  assert.deepEqual(own, [
    { name: "eth0", address: "192.168.0.32", cidr: "192.168.0.0/24" },
    { name: "wg0", address: "10.8.0.1", cidr: "10.8.0.0/24" },
  ]);
});

test("runInitialSetup creates network, device, interface and service", async () => {
  const client = fakeClient();
  const result = await runInitialSetup(EVENT, {
    client,
    ownInterfaces: OWN,
    osHostname: () => "sandbox",
  });
  assert.equal(result.created.length, 4);
  assert.deepEqual(
    client.calls.map((call) => `${call.method} ${call.path}`),
    [
      "POST /api/networks",
      "POST /api/devices",
      "POST /api/interfaces",
      "PUT /api/devices/102",
      "POST /api/services",
    ],
  );
  const [network, device, iface, deviceUpdate, service] = client.calls;
  assert.equal(network.body.name, "おうちLAN");
  assert.equal(network.body.cidr, "192.168.0.0/24");
  assert.equal(device.body.hostname, "sandbox");
  assert.equal(iface.body.name, "eth0");
  assert.equal(iface.body.ip, "192.168.0.32");
  assert.equal(iface.body.networkId, 101);
  assert.equal(deviceUpdate.body.managementInterfaceId, 103);
  assert.equal(service.body.petname, "ouchi.local");
  assert.equal(service.body.port, 3001);
  assert.equal(service.body.deviceId, 102);
});

test("runInitialSetup is idempotent when everything already exists", async () => {
  const client = fakeClient({
    networks: [{ id: 2, projectId: 1, name: "おうちLAN", cidr: "192.168.0.0/24" }],
    devices: [
      {
        id: 6,
        projectId: 1,
        hostname: "sandbox",
        category: "physical",
        meterEnabled: false,
        managementInterfaceId: 7,
        interfaces: [
          { id: 7, name: "eth0", kind: "physical", networkId: 2, ip: "192.168.0.32" },
        ],
      },
    ],
    services: [
      { id: 9, projectId: 1, deviceId: 6, petname: "ouchi.local", port: 3001, protocol: "tcp" },
    ],
  });
  const result = await runInitialSetup(EVENT, {
    client,
    ownInterfaces: OWN,
    osHostname: () => "sandbox",
  });
  assert.equal(result.created.length, 0);
  assert.equal(result.reused.length, 4);
  assert.deepEqual(client.calls, []);
});

test("runInitialSetup resolves a hostname and matches the own NIC", async () => {
  const client = fakeClient();
  const result = await runInitialSetup(
    { ...EVENT, hostname: "sandbox.local" },
    {
      client,
      ownInterfaces: OWN,
      lookup: async () => [{ address: "192.168.0.32", family: 4 }],
    },
  );
  assert.equal(result.device.hostname, "sandbox.local");
});

test("handleInitialSetup reports failure when the hostname does not match", async () => {
  const client = fakeClient();
  const result = await handleInitialSetup(
    { ...EVENT, hostname: "example.com" },
    {
      client,
      ownInterfaces: OWN,
      lookup: async () => [{ address: "203.0.113.1", family: 4 }],
    },
  );
  assert.equal(result, null);
  assert.deepEqual(client.calls, []);
  assert.equal(client.reports.length, 1);
  assert.equal(client.reports[0].level, "error");
  assert.equal(client.reports[0].title, "初期セットアップに失敗しました");
  assert.match(client.reports[0].blocks[0].text, /一致しません/);
});

test("handleInitialSetup reports success", async () => {
  const client = fakeClient();
  await handleInitialSetup(EVENT, {
    client,
    ownInterfaces: OWN,
    osHostname: () => "sandbox",
  });
  assert.equal(client.reports.length, 1);
  assert.equal(client.reports[0].level, "info");
  assert.equal(client.reports[0].title, "初期セットアップが完了しました");
  assert.match(client.reports[0].blocks[0].text, /作成: ネットワーク/);
});

test("slot dispatches initial-setup to the handler", async () => {
  const seen = [];
  const slot = new MailSlot({
    onInitialSetup: async (event) => {
      seen.push(event);
    },
  });
  const { response, cycleDue } = slot.handleEvent(EVENT);
  assert.deepEqual(response, {});
  assert.equal(cycleDue, false);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(seen, [EVENT]);
});
