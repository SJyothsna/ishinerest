package com.istudy.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.util.matcher.AntPathRequestMatcher;
import org.springframework.security.web.util.matcher.OrRequestMatcher;

/** Lets Swagger UI and the OpenAPI document load in a browser. Local profile only; never active with postgres/production. */
@Configuration
@Profile("local")
public class LocalSwaggerSecurity {

  @Bean
  @Order(Ordered.HIGHEST_PRECEDENCE + 1)
  SecurityFilterChain swaggerSecurityChain(HttpSecurity http) throws Exception {
    return http
      .securityMatcher(
        new OrRequestMatcher(
          new AntPathRequestMatcher("/swagger-ui/**"),
          new AntPathRequestMatcher("/swagger-ui.html"),
          new AntPathRequestMatcher("/v3/api-docs/**")
        )
      )
      .authorizeHttpRequests(a -> a.anyRequest().permitAll())
      .csrf(c -> c.disable())
      .build();
  }
}
