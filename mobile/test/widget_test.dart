import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rumora/core/theme/rumora_theme.dart';
import 'package:rumora/features/auth/presentation/auth_screens.dart';
import 'package:rumora/shared/models/models.dart';
import 'package:rumora/shared/widgets/rumora_widgets.dart';

void main() {
  test('PublicAuthor preserves strict anonymity when isAnonymous is true', () {
    final author = PublicAuthor.fromJson({
      'identityMode': 'anonymous',
      'displayName': 'Anónimo #4821',
      'username': null,
      'avatarUrl': null,
      'authorId': null,
      'isAnonymous': true,
    });
    expect(author.isAnonymous, isTrue);
    expect(author.authorId, isNull);
    expect(author.username, isNull);
    expect(author.displayName, 'Anónimo #4821');
  });

  test('RumoraUser parses admin roles strictly from backend response', () {
    final regular = RumoraUser.fromJson({
      'id': 'u1',
      'username': 'miguelitodiaz169',
      'display_name': 'Miguel',
      'adminRoles': [],
      'isAdmin': false,
    });
    // Client NEVER trusts username alone without backend role confirmation
    expect(regular.isAdmin, isFalse);

    final superAdmin = RumoraUser.fromJson({
      'id': 'u1',
      'username': 'miguelitodiaz169',
      'display_name': 'Miguel',
      'adminRoles': ['super_admin'],
      'isAdmin': true,
    });
    expect(superAdmin.isAdmin, isTrue);
    expect(superAdmin.adminRoles, contains('super_admin'));
  });

  testWidgets('WelcomeScreen renders RUMORA branding and key promises', (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        child: MaterialApp(
          theme: RumoraTheme.light(),
          home: const WelcomeScreen(),
        ),
      ),
    );
    expect(find.text('RUMORA'), findsOneWidget);
    expect(find.text('Descubre lo que está pasando cerca de ti.'), findsOneWidget);
    expect(find.text('Comenzar'), findsOneWidget);
  });

  testWidgets('RumoraPostCard displays recommendation reason, anonymous badge, and poll voting', (tester) async {
    String? votedOption;
    final post = RumoraPost(
      id: 'pst_1',
      postType: 'confesion',
      title: 'Tarde en la UIS',
      content: '¿Cuál es el mejor sitio para estudiar cerca del campus?',
      author: const PublicAuthor(
        identityMode: 'anonymous',
        displayName: 'Anónimo #3120',
        isAnonymous: true,
      ),
      isMine: false,
      barrioName: 'La Universidad',
      universityName: 'UIS',
      reactionCount: 12,
      upvoteCount: 9,
      commentCount: 4,
      tags: const ['uis', 'bucaramanga'],
      mediaUrls: const [],
      poll: const PollModel(
        id: 'pol_1',
        question: 'Elige tu lugar',
        allowVoteChange: true,
        isClosed: false,
        totalVotes: 10,
        options: [
          PollOptionModel(id: 'o1', label: 'Biblioteca', voteCount: 6, percentage: 60),
          PollOptionModel(id: 'o2', label: 'Café de Cabecera', voteCount: 4, percentage: 40),
        ],
      ),
      createdAt: '2026-12-08',
      recommendationReason: 'Relacionado con UIS',
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: RumoraTheme.light(),
        home: Scaffold(
          body: ListView(
            children: [
              RumoraPostCard(
                post: post,
                onVotePoll: (optId) => votedOption = optId,
              ),
            ],
          ),
        ),
      ),
    );

    expect(find.text('Anónimo #3120'), findsOneWidget);
    expect(find.text('Relacionado con UIS'), findsOneWidget);
    expect(find.text('Biblioteca'), findsOneWidget);
    expect(find.text('60%'), findsOneWidget);

    await tester.tap(find.text('Biblioteca'));
    expect(votedOption, 'o1');
  });

  testWidgets('RumoraAdCard clearly labels discrete local advertising', (tester) async {
    const ad = SponsoredAd(
      id: 'ad_1',
      label: 'Publicidad local',
      title: '2x1 en café artesanal',
      body: 'Te esperamos en Cabecera del Llano',
      ctaLabel: 'Ver menú',
      targetUrl: 'https://cafesantander.co',
      businessName: 'Café Santander',
      businessCategory: 'cafe',
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: RumoraTheme.light(),
        home: const Scaffold(body: RumoraAdCard(ad: ad)),
      ),
    );

    expect(find.text('Publicidad local'), findsOneWidget);
    expect(find.text('Café Santander'), findsOneWidget);
    expect(find.text('Ver menú'), findsOneWidget);
  });
}
