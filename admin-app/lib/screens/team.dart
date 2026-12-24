import 'package:flutter/material.dart';

import '../api.dart';
import '../config.dart';

class TeamScreen extends StatefulWidget {
  final AdminApi api;
  final Map<String, dynamic> me;
  const TeamScreen({super.key, required this.api, required this.me});
  @override
  State<TeamScreen> createState() => _TeamScreenState();
}

class _TeamScreenState extends State<TeamScreen> {
  List<Map<String, dynamic>> _admins = [];
  List<Map<String, dynamic>> _stores = [];
  bool _loading = true;
  String? _error;
  bool get _isSuper => widget.me['role'] == 'super';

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
      _admins = await widget.api.admins();
      if (_isSuper) {
        try {
          _stores = await widget.api.retailers();
        } catch (_) {
          /* optional */
        }
      }
    } catch (e) {
      _error = e.toString();
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
          ? Center(child: Text(_error!))
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView.separated(
                itemCount: _admins.length,
                separatorBuilder: (_, _) => const Divider(height: 1),
                itemBuilder: (context, i) => _tile(_admins[i]),
              ),
            ),
      floatingActionButton: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          if (_isSuper) ...[
            FloatingActionButton.extended(
              heroTag: 'addStore',
              onPressed: _addStore,
              icon: const Icon(Icons.storefront),
              label: const Text('Add store'),
            ),
            const SizedBox(height: 12),
          ],
          FloatingActionButton.extended(
            heroTag: 'addMember',
            onPressed: _addMember,
            icon: const Icon(Icons.person_add),
            label: const Text('Add member'),
          ),
        ],
      ),
    );
  }

  // Platform (super) admins create a store, then optionally its first store-admin
  // login in the same step. Store admins then manage their own customers and team.
  Future<void> _addStore() async {
    final name = TextEditingController();
    final phone = TextEditingController();
    final adminEmail = TextEditingController();
    final adminName = TextEditingController();
    final adminPassword = TextEditingController();
    bool withAdmin = true;
    String? error;

    final created = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setD) => AlertDialog(
          title: const Text('Add store'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: name,
                  decoration: const InputDecoration(labelText: 'Store name'),
                ),
                TextField(
                  controller: phone,
                  decoration:
                      const InputDecoration(labelText: 'Store phone (optional)'),
                  keyboardType: TextInputType.phone,
                ),
                const SizedBox(height: 4),
                CheckboxListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  value: withAdmin,
                  title: const Text('Create a store-admin login now'),
                  onChanged: (v) => setD(() => withAdmin = v ?? false),
                ),
                if (withAdmin) ...[
                  TextField(
                    controller: adminName,
                    decoration:
                        const InputDecoration(labelText: 'Store admin name'),
                  ),
                  TextField(
                    controller: adminEmail,
                    decoration:
                        const InputDecoration(labelText: 'Store admin email'),
                    keyboardType: TextInputType.emailAddress,
                  ),
                  TextField(
                    controller: adminPassword,
                    decoration: const InputDecoration(
                        labelText: 'Password (8+ chars)'),
                    obscureText: true,
                  ),
                ],
                if (error != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 8),
                    child: Text(error!,
                        style: const TextStyle(color: Colors.red)),
                  ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () async {
                if (name.text.trim().isEmpty) {
                  setD(() => error = 'Store name is required');
                  return;
                }
                if (withAdmin &&
                    (adminEmail.text.trim().isEmpty ||
                        adminPassword.text.length < 8)) {
                  setD(() => error =
                      'Store admin needs an email and an 8+ char password');
                  return;
                }
                try {
                  final store = await widget.api.createRetailer(
                    name.text.trim(),
                    phone.text.trim().isEmpty ? null : phone.text.trim(),
                  );
                  if (withAdmin) {
                    await widget.api.createAdmin({
                      'name': adminName.text.trim(),
                      'email': adminEmail.text.trim(),
                      'password': adminPassword.text,
                      'role': 'retailer',
                      'retailerId': store['id'],
                    });
                  }
                  if (ctx.mounted) Navigator.pop(ctx, true);
                } catch (e) {
                  setD(() => error = e.toString());
                }
              },
              child: const Text('Create'),
            ),
          ],
        ),
      ),
    );
    if (created == true) await _load();
  }

  Widget _tile(Map<String, dynamic> a) {
    final perms = ((a['permissions'] as List?) ?? [])
        .map((e) => e.toString())
        .toList();
    final isSelf = a['id'] == widget.me['id'];
    return ListTile(
      leading: CircleAvatar(
        child: Text(
          (a['name'] ?? a['email'] ?? '?')
              .toString()
              .substring(0, 1)
              .toUpperCase(),
        ),
      ),
      title: Text('${a['name'] ?? a['email']}${isSelf ? '  (you)' : ''}'),
      subtitle: Text(
        '${a['email']} · ${a['role']}'
        '${perms.isNotEmpty ? '\n${perms.join(', ')}' : ''}',
      ),
      isThreeLine: perms.isNotEmpty,
      trailing: (_isSuper && a['role'] != 'super')
          ? PopupMenuButton<String>(
              onSelected: (v) {
                if (v == 'perms') _editPermissions(a);
                if (v == 'delete') _delete(a);
              },
              itemBuilder: (_) => const [
                PopupMenuItem(value: 'perms', child: Text('Edit permissions')),
                PopupMenuItem(value: 'delete', child: Text('Remove')),
              ],
            )
          : null,
    );
  }

  Future<void> _editPermissions(Map<String, dynamic> a) async {
    final current = ((a['permissions'] as List?) ?? [])
        .map((e) => e.toString())
        .toSet();
    // all_retailers is managed by the server for team members with no store; show the rest.
    final editable = grantable.keys.where((k) => k != 'all_retailers').toList();
    final selected = {for (final k in editable) k: current.contains(k)};
    final saved = await showDialog<Map<String, bool>>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setD) => AlertDialog(
          title: Text('Permissions · ${a['name'] ?? a['email']}'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                for (final k in editable)
                  CheckboxListTile(
                    dense: true,
                    value: selected[k],
                    title: Text(grantable[k]!),
                    onChanged: (v) => setD(() => selected[k] = v ?? false),
                  ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, selected),
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );
    if (saved == null) return;
    final perms = [
      ...saved.entries.where((e) => e.value).map((e) => e.key),
      if (current.contains('all_retailers')) 'all_retailers',
    ];
    try {
      await widget.api.setAdminPermissions(a['id'] as int, perms);
      await _load();
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('Failed: $e')));
    }
  }

  Future<void> _delete(Map<String, dynamic> a) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Remove ${a['name'] ?? a['email']}?'),
        content: const Text('They will lose access immediately.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: Colors.red),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Remove'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await widget.api.deleteAdmin(a['id'] as int);
      await _load();
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('Failed: $e')));
    }
  }

  Future<void> _addMember() async {
    final name = TextEditingController();
    final email = TextEditingController();
    final password = TextEditingController();
    String role = _isSuper ? 'staff' : 'staff';
    int? store;
    final editable = grantable.keys.where((k) => k != 'all_retailers').toList();
    final perms = {for (final k in editable) k: false};
    String? error;

    final created = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setD) => AlertDialog(
          title: const Text('Add team member'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: name,
                  decoration: const InputDecoration(labelText: 'Name'),
                ),
                TextField(
                  controller: email,
                  decoration: const InputDecoration(labelText: 'Email'),
                  keyboardType: TextInputType.emailAddress,
                ),
                TextField(
                  controller: password,
                  decoration: const InputDecoration(
                    labelText: 'Password (8+ chars)',
                  ),
                  obscureText: true,
                ),
                if (_isSuper) ...[
                  const SizedBox(height: 8),
                  DropdownButtonFormField<String>(
                    initialValue: role,
                    decoration: const InputDecoration(labelText: 'Role'),
                    items: const [
                      DropdownMenuItem(value: 'staff', child: Text('Staff')),
                      DropdownMenuItem(
                        value: 'retailer',
                        child: Text('Store manager'),
                      ),
                    ],
                    onChanged: (v) => setD(() => role = v ?? 'staff'),
                  ),
                  DropdownButtonFormField<int?>(
                    initialValue: store,
                    decoration: const InputDecoration(
                      labelText: 'Store (leave empty = super team, all stores)',
                    ),
                    items: [
                      const DropdownMenuItem(
                        value: null,
                        child: Text('All stores (super team)'),
                      ),
                      for (final s in _stores)
                        DropdownMenuItem(
                          value: s['id'] as int,
                          child: Text(s['name']?.toString() ?? '#${s['id']}'),
                        ),
                    ],
                    onChanged: (v) => setD(() => store = v),
                  ),
                  const SizedBox(height: 8),
                  const Align(
                    alignment: Alignment.centerLeft,
                    child: Text(
                      'Permissions',
                      style: TextStyle(fontWeight: FontWeight.w600),
                    ),
                  ),
                  for (final k in editable)
                    CheckboxListTile(
                      dense: true,
                      value: perms[k],
                      title: Text(grantable[k]!),
                      onChanged: (v) => setD(() => perms[k] = v ?? false),
                    ),
                ],
                if (error != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 8),
                    child: Text(
                      error!,
                      style: const TextStyle(color: Colors.red),
                    ),
                  ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () async {
                try {
                  final body = {
                    'name': name.text.trim(),
                    'email': email.text.trim(),
                    'password': password.text,
                    if (_isSuper) 'role': role,
                    if (_isSuper) 'retailerId': store,
                    if (_isSuper)
                      'permissions': perms.entries
                          .where((e) => e.value)
                          .map((e) => e.key)
                          .toList(),
                  };
                  await widget.api.createAdmin(body);
                  if (ctx.mounted) Navigator.pop(ctx, true);
                } catch (e) {
                  setD(() => error = e.toString());
                }
              },
              child: const Text('Add'),
            ),
          ],
        ),
      ),
    );
    if (created == true) await _load();
  }
}
