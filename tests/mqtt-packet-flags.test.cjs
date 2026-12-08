const assert = require('node:assert/strict');
const fs = require('node:fs');

const library = fs.readFileSync('firmware/esp8266/lib/PubSubClient/src/PubSubClient.cpp', 'utf8');
const header = fs.readFileSync('firmware/esp8266/lib/PubSubClient/src/PubSubClient.h', 'utf8');
const firmware = fs.readFileSync('firmware/esp8266/src/main.ino', 'utf8');
const platformio = fs.readFileSync('firmware/esp8266/platformio.ini', 'utf8');
const libraryManifest = JSON.parse(fs.readFileSync('firmware/esp8266/lib/PubSubClient/library.json', 'utf8'));

assert.match(library, /lastMessageRetained = \(this->buffer\[0\] & 0x01\) != 0/);
assert.match(library, /lastMessageDuplicate = \(this->buffer\[0\] & 0x08\) != 0/);
assert.match(header, /boolean wasRetainedMessage\(\) const/);
assert.match(header, /boolean wasDuplicateMessage\(\) const/);
assert.equal(libraryManifest.version, '2.8');
assert.doesNotMatch(platformio, /knolleary\/PubSubClient/);
const commandGuard = firmware.slice(firmware.indexOf('void mqttCallback('), firmware.indexOf('\nconst char *mqttStateName'));
assert.match(commandGuard, /commandTopic && \(mqtt\.wasRetainedMessage\(\) \|\| mqtt\.wasDuplicateMessage\(\)\)/);
assert.ok(commandGuard.indexOf('commandTopic && (mqtt.wasRetainedMessage()') < commandGuard.indexOf('if (t == MQTT_BASE "/mode/set")'), 'packet freshness guard must run before command handlers');
assert.match(commandGuard, /STALE_MQTT_COMMAND/);
console.log('PASS MQTT packet flags: retained and duplicate command packets are rejected before firmware handlers');
