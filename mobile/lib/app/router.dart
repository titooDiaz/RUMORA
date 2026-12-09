import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../core/theme/rumora_theme.dart';
import '../features/admin/presentation/admin_screen.dart';
import '../features/advertising/presentation/advertising_screens.dart';
import '../features/auth/presentation/auth_screens.dart';
import '../features/communities/presentation/communities_screens.dart';
import '../features/feed/presentation/feed_screen.dart';
import '../features/location/presentation/location_selection_screen.dart';
import '../features/map/presentation/map_screen.dart';
import '../features/moderation/presentation/reports_screen.dart';
import '../features/notifications/presentation/notifications_screen.dart';
import '../features/posts/presentation/post_screens.dart';
import '../features/profile/presentation/profile_screens.dart';
import '../features/search/presentation/search_screen.dart';
import '../features/settings/presentation/settings_and_privacy_screens.dart';
import '../features/trends/presentation/trends_screen.dart';

class RumoraMainShell extends StatelessWidget {
  final StatefulNavigationShell navigationShell;
  const RumoraMainShell({super.key, required this.navigationShell});

  @override
  Widget build(BuildContext context) {
    final currentIdx = navigationShell.currentIndex;

    return Scaffold(
      body: navigationShell,
      bottomNavigationBar: SafeArea(
        top: false,
        child: Container(
          height: 68,
          decoration: const BoxDecoration(
            color: RumoraColors.white,
            border: Border(top: BorderSide(color: RumoraColors.border, width: 1)),
          ),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.spaceAround,
            children: [
              _NavItem(
                icon: currentIdx == 0 ? Icons.home_rounded : Icons.home_outlined,
                label: 'Inicio',
                active: currentIdx == 0,
                onTap: () => navigationShell.goBranch(0),
              ),
              _NavItem(
                icon: currentIdx == 1 ? Icons.search_rounded : Icons.search_outlined,
                label: 'Buscar',
                active: currentIdx == 1,
                onTap: () => navigationShell.goBranch(1),
              ),
              // Section 3: Highlighted circular turquoise Publish button (Section 5.5)
              Semantics(
                button: true,
                label: 'Crear publicación',
                child: GestureDetector(
                  onTap: () => context.push('/create-post'),
                  child: Container(
                    width: 50,
                    height: 50,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: RumoraColors.turquoise,
                      boxShadow: [
                        BoxShadow(
                          color: RumoraColors.turquoise.withValues(alpha: 0.35),
                          blurRadius: 10,
                          offset: const Offset(0, 4),
                        ),
                      ],
                    ),
                    child: const Icon(Icons.add_rounded, color: RumoraColors.white, size: 28),
                  ),
                ),
              ),
              _NavItem(
                icon: currentIdx == 2 ? Icons.notifications_rounded : Icons.notifications_outlined,
                label: 'Alertas',
                active: currentIdx == 2,
                onTap: () => navigationShell.goBranch(2),
              ),
              _NavItem(
                icon: currentIdx == 3 ? Icons.person_rounded : Icons.person_outline_rounded,
                label: 'Perfil',
                active: currentIdx == 3,
                onTap: () => navigationShell.goBranch(3),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _NavItem extends StatelessWidget {
  final IconData icon;
  final String label;
  final bool active;
  final VoidCallback onTap;

  const _NavItem({
    required this.icon,
    required this.label,
    required this.active,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final color = active ? RumoraColors.turquoiseDark : RumoraColors.textSecondary;
    return InkWell(
      borderRadius: BorderRadius.circular(12),
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, color: color, size: 24),
            const SizedBox(height: 2),
            Text(
              label,
              style: TextStyle(
                fontSize: 11,
                fontWeight: active ? FontWeight.w700 : FontWeight.w500,
                color: color,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

final rumoraRouter = GoRouter(
  initialLocation: '/splash',
  routes: [
    GoRoute(path: '/splash', builder: (_, __) => const SplashScreen()),
    GoRoute(path: '/welcome', builder: (_, __) => const WelcomeScreen()),
    GoRoute(path: '/login', builder: (_, __) => const LoginScreen()),
    GoRoute(
      path: '/location',
      builder: (_, state) => LocationSelectionScreen(
        fromSettings: state.uri.queryParameters['fromSettings'] == 'true',
      ),
    ),
    GoRoute(path: '/setup', builder: (_, __) => const InitialSetupScreen()),

    StatefulShellRoute.indexedStack(
      builder: (_, __, shell) => RumoraMainShell(navigationShell: shell),
      branches: [
        StatefulShellBranch(routes: [
          GoRoute(path: '/feed', builder: (_, __) => const FeedScreen()),
        ]),
        StatefulShellBranch(routes: [
          GoRoute(
            path: '/search',
            builder: (_, state) => SearchScreen(initialQuery: state.uri.queryParameters['q']),
          ),
        ]),
        StatefulShellBranch(routes: [
          GoRoute(path: '/notifications', builder: (_, __) => const NotificationsScreen()),
        ]),
        StatefulShellBranch(routes: [
          GoRoute(path: '/profile', builder: (_, __) => const ProfileScreen()),
        ]),
      ],
    ),

    GoRoute(
      path: '/create-post',
      builder: (_, state) => CreatePostScreen(
        initialCommunityId: state.uri.queryParameters['communityId'],
      ),
    ),
    GoRoute(
      path: '/posts/:id',
      builder: (_, state) => PostDetailScreen(postId: state.pathParameters['id']!),
    ),
    GoRoute(
      path: '/posts/:id/comments',
      builder: (_, state) => CommentsScreen(postId: state.pathParameters['id']!),
    ),
    GoRoute(
      path: '/polls/:id',
      builder: (_, state) => PollsScreen(pollId: state.pathParameters['id']!),
    ),
    GoRoute(path: '/trends', builder: (_, __) => const TrendsScreen()),
    GoRoute(path: '/map', builder: (_, __) => const MapScreen()),
    GoRoute(path: '/communities', builder: (_, __) => const CommunitiesScreen()),
    GoRoute(path: '/communities/create', builder: (_, __) => const CreateCommunityScreen()),
    GoRoute(
      path: '/communities/:id',
      builder: (_, state) => CommunityDetailScreen(communityId: state.pathParameters['id']!),
    ),
    GoRoute(path: '/profile/edit', builder: (_, __) => const EditProfileScreen()),
    GoRoute(
      path: '/u/:username',
      builder: (_, state) => ProfileScreen(username: state.pathParameters['username']),
    ),
    GoRoute(path: '/settings', builder: (_, __) => const SettingsScreen()),
    GoRoute(path: '/privacy', builder: (_, __) => const PrivacyScreen()),
    GoRoute(
      path: '/reports',
      builder: (_, state) => ReportsScreen(
        targetType: state.uri.queryParameters['targetType'],
        targetId: state.uri.queryParameters['targetId'],
      ),
    ),
    GoRoute(path: '/admin', builder: (_, __) => const AdminScreen()),
    GoRoute(path: '/advertising/business', builder: (_, __) => const AdvertiserScreen()),
    GoRoute(
      path: '/advertising/campaigns',
      builder: (_, state) => AdCampaignsScreen(
        advertiserId: state.uri.queryParameters['advertiserId'],
      ),
    ),
  ],
);
