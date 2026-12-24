import 'dart:convert';
import 'package:flutter/material.dart';

import '../api.dart';

/// Pick which apps to block on the phone, plus the camera toggle.
class AppPolicyScreen extends StatefulWidget {
  final AdminApi api;
  final int deviceId;
  const AppPolicyScreen({super.key, required this.api, required this.deviceId});
  @override
  State<AppPolicyScreen> createState() => _AppPolicyScreenState();
}

class _AppPolicyScreenState extends State<AppPolicyScreen> {
  List<Map<String, dynamic>> _apps = [];
  final Set<String> _blocked = {};
  bool _camera = false;
  bool _loading = true;
  bool _busy = false;
  String? _error;
  String _q = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      _apps = await widget.api.deviceApps(widget.deviceId);
      final policy = await widget.api.appPolicy(widget.deviceId);
      _blocked
        ..clear()
        ..addAll(
          ((policy['blockedPackages'] as List?) ?? const []).map(
            (e) => e.toString(),
          ),
        );
      _camera = policy['cameraDisabled'] == true;
    } catch (e) {
      _error = e.toString();
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _save() async {
    setState(() => _busy = true);
    try {
      await widget.api.setAppPolicy(
        widget.deviceId,
        _blocked.toList(),
        _camera,
      );
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('Policy applied')));
        Navigator.pop(context);
      }
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('Failed: $e')));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  // Apply the current selection immediately (per-app lock toggle), without leaving.
  Future<void> _applyNow() async {
    try {
      await widget.api
          .setAppPolicy(widget.deviceId, _blocked.toList(), _camera);
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('Failed: $e')));
    }
  }

  // The app's real launcher icon (base64 data URI reported by the phone), or a fallback.
  Widget _appIcon(dynamic icon) {
    if (icon is String && icon.startsWith('data:image')) {
      try {
        final bytes = base64Decode(icon.substring(icon.indexOf(',') + 1));
        return ClipRRect(
          borderRadius: BorderRadius.circular(8),
          child: Image.memory(bytes,
              width: 40,
              height: 40,
              gaplessPlayback: true,
              errorBuilder: (_, __, ___) => _iconFallback()),
        );
      } catch (_) {/* fall through */}
    }
    return _iconFallback();
  }

  Widget _iconFallback() => Container(
        width: 40,
        height: 40,
        decoration: BoxDecoration(
            color: Colors.black12, borderRadius: BorderRadius.circular(8)),
        child: const Icon(Icons.android, size: 22, color: Colors.black38),
      );

  @override
  Widget build(BuildContext context) {
    final q = _q.toLowerCase();
    final rows = _apps
        .where(
          (a) =>
              q.isEmpty ||
              (a['label'] ?? '').toString().toLowerCase().contains(q) ||
              (a['package'] ?? '').toString().toLowerCase().contains(q),
        )
        .toList();
    return Scaffold(
      appBar: AppBar(
        title: const Text('Apps / camera'),
        actions: [
          TextButton(
            onPressed: _busy || _loading ? null : _save,
            child: const Text('Apply', style: TextStyle(color: Colors.white)),
          ),
        ],
      ),
      bottomNavigationBar: (_loading || _error != null)
          ? null
          : SafeArea(
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: SizedBox(
                  height: 50,
                  child: ElevatedButton.icon(
                    onPressed: _busy ? null : _save,
                    icon: _busy
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(
                                strokeWidth: 2, color: Colors.white))
                        : const Icon(Icons.check),
                    label: Text(_busy
                        ? 'Applying…'
                        : 'Apply${_blocked.isNotEmpty ? ' (${_blocked.length} blocked)' : ''}${_camera ? ' + camera' : ''}'),
                    style: ElevatedButton.styleFrom(
                        backgroundColor: Theme.of(context).colorScheme.primary,
                        foregroundColor: Colors.white,
                        textStyle: const TextStyle(
                            fontSize: 16, fontWeight: FontWeight.w600)),
                  ),
                ),
              ),
            ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
          ? Center(child: Text(_error!))
          : Column(
              children: [
                SwitchListTile(
                  title: const Text('Disable camera'),
                  value: _camera,
                  onChanged: (v) => setState(() => _camera = v),
                ),
                const Divider(height: 1),
                Padding(
                  padding: const EdgeInsets.all(8),
                  child: TextField(
                    decoration: const InputDecoration(
                      prefixIcon: Icon(Icons.search),
                      hintText: 'Search apps',
                      isDense: true,
                      border: OutlineInputBorder(),
                    ),
                    onChanged: (v) => setState(() => _q = v),
                  ),
                ),
                if (_apps.isEmpty)
                  const Expanded(
                    child: Center(
                      child: Padding(
                        padding: EdgeInsets.all(24),
                        child: Text(
                          'No apps reported yet. They arrive after the phone enrols and syncs.',
                          textAlign: TextAlign.center,
                        ),
                      ),
                    ),
                  ),
                if (_apps.isNotEmpty)
                  Expanded(
                    child: ListView.builder(
                      itemCount: rows.length,
                      itemBuilder: (context, i) {
                        final a = rows[i];
                        final pkg = a['package'].toString();
                        final blockable = a['blockable'] != false;
                        final locked = _blocked.contains(pkg);
                        void toggle(bool v) {
                          setState(() =>
                              v ? _blocked.add(pkg) : _blocked.remove(pkg));
                          _applyNow();
                        }

                        return ListTile(
                          dense: true,
                          leading: _appIcon(a['icon']),
                          title: Text(a['label']?.toString() ?? pkg),
                          subtitle: Text(
                            '$pkg${a['system'] == true ? '  · system' : ''}${blockable ? '' : '  · protected'}',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                          // A clear on/off switch: ON (red) = app blocked on the phone.
                          // Applies immediately. Protected apps can't be blocked.
                          trailing: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text(
                                !blockable
                                    ? 'Protected'
                                    : (locked ? 'Blocked' : 'Allowed'),
                                style: TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w600,
                                  color: !blockable
                                      ? Colors.black38
                                      : (locked ? Colors.red : Colors.green),
                                ),
                              ),
                              const SizedBox(width: 6),
                              Switch(
                                value: locked,
                                activeColor: Colors.red,
                                thumbIcon: WidgetStateProperty.resolveWith(
                                  (s) => s.contains(WidgetState.selected)
                                      ? const Icon(Icons.lock, size: 14)
                                      : const Icon(Icons.lock_open, size: 14),
                                ),
                                onChanged: blockable ? toggle : null,
                              ),
                            ],
                          ),
                          onTap: blockable ? () => toggle(!locked) : null,
                        );
                      },
                    ),
                  ),
              ],
            ),
    );
  }
}
